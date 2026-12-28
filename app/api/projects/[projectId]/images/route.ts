import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getOwnedProject } from '@/lib/project-agent-state';
import {
  buildImageKitGenerationUrl,
  buildImageKitTransformationUrl,
  getImageKitUrlEndpoint,
  ImageKitError,
  isProjectImageKitAssetUrl,
  uploadImageKitAsset,
  waitForImageKitAsset,
} from '@/lib/imagekit';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';

export const runtime = 'nodejs';
export const maxDuration = 120;

type RouteParams = { params: Promise<{ projectId: string }> };

const ELEMENT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const imageCommandSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('replace'),
    screenId: z.string().regex(ELEMENT_ID),
    elementId: z.string().regex(ELEMENT_ID),
  }),
  z.object({
    action: z.literal('generate'),
    screenId: z.string().regex(ELEMENT_ID),
    elementId: z.string().regex(ELEMENT_ID),
    prompt: z.string().trim().min(3).max(600),
  }),
  z.object({
    action: z.literal('transform'),
    screenId: z.string().regex(ELEMENT_ID),
    elementId: z.string().regex(ELEMENT_ID),
    prompt: z.string().trim().min(3).max(600),
    operation: z.enum(['edit', 'change-background']),
    sourceUrl: z.string().url().max(2048),
  }),
]);

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_REQUEST_BYTES = MAX_IMAGE_BYTES + 64 * 1024;
const IMAGE_TYPES: Record<string, string> = {
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function isFile(value: FormDataEntryValue | null): value is File {
  return value !== null && typeof value !== 'string' && typeof value.arrayBuffer === 'function';
}

function field(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function imageKitErrorResponse(error: ImageKitError) {
  return NextResponse.json({ error: error.message }, {
    status: error.statusCode,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const origin = request.headers.get('origin');
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'Request origin could not be verified.' }, { status: 403 });
  }

  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) {
    return NextResponse.json({ error: 'Sign in to edit project images.' }, { status: 401 });
  }

  const { projectId } = await params;
  const project = await getOwnedProject(projectId, authenticated.identity.id);
  if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  if (project.agentState?.status !== 'completed') {
    return NextResponse.json({ error: 'Generate the project screens before editing an image.' }, { status: 409 });
  }

  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
    return NextResponse.json({ error: 'Choose an image that is 8 MB or smaller.' }, { status: 413 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Could not read the image request.' }, { status: 400 });
  }

  const action = field(formData, 'action');
  const commandData = {
    action,
    screenId: field(formData, 'screenId'),
    elementId: field(formData, 'elementId'),
    ...(action !== 'replace' ? { prompt: field(formData, 'prompt') } : {}),
    ...(action === 'transform' ? {
      operation: field(formData, 'operation'),
      sourceUrl: field(formData, 'sourceUrl'),
    } : {}),
  };
  const parsedCommand = imageCommandSchema.safeParse(commandData);
  if (!parsedCommand.success) {
    return NextResponse.json({ error: 'Choose an image action and provide valid instructions.' }, { status: 400 });
  }

  const { screenId, elementId } = parsedCommand.data;
  const screen = project.agentState.generatedScreens.find((item) => item.id === screenId);
  const element = screen?.editableElements?.find((item) => item.id === elementId);
  if (!element || element.elementType !== 'image') {
    return NextResponse.json({ error: 'Select an image component from a completed screen.' }, { status: 409 });
  }

  try {
    const endpoint = getImageKitUrlEndpoint();
    let imageUrl: string;

    if (parsedCommand.data.action === 'replace') {
      const file = formData.get('file');
      if (!isFile(file) || file.size === 0) {
        return NextResponse.json({ error: 'Choose an image file to replace this image.' }, { status: 400 });
      }
      if (file.size > MAX_IMAGE_BYTES) {
        return NextResponse.json({ error: 'Choose an image that is 8 MB or smaller.' }, { status: 413 });
      }
      const extension = IMAGE_TYPES[file.type.toLowerCase()];
      if (!extension) {
        return NextResponse.json({ error: 'Use a JPEG, PNG, WebP, GIF, or AVIF image.' }, { status: 415 });
      }

      const fileName = `${randomUUID()}.${extension}`;
      imageUrl = await uploadImageKitAsset(
        file,
        fileName,
        `/appforge/${projectId}/${screenId}/${elementId}`,
        endpoint,
      );
      if (!isProjectImageKitAssetUrl(imageUrl, projectId, screenId, elementId, endpoint)) {
        throw new ImageKitError('ImageKit returned an image outside this project folder.', 502);
      }
    } else if (parsedCommand.data.action === 'generate') {
      const fileName = `${randomUUID()}.png`;
      imageUrl = buildImageKitGenerationUrl(
        endpoint,
        parsedCommand.data.prompt,
        `appforge/${projectId}/${screenId}/${elementId}/${fileName}`,
      );
      await waitForImageKitAsset(imageUrl);
    } else {
      const { operation, prompt, sourceUrl } = parsedCommand.data;
      if (!isProjectImageKitAssetUrl(sourceUrl, projectId, screenId, elementId, endpoint)) {
        return NextResponse.json({ error: 'Select an image saved to this component before transforming it.' }, { status: 400 });
      }
      imageUrl = buildImageKitTransformationUrl(sourceUrl, operation, prompt, endpoint);
      await waitForImageKitAsset(imageUrl);
    }

    return NextResponse.json({ imageUrl }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof ImageKitError) return imageKitErrorResponse(error);
    console.error('[imagekit] Image request failed', {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    throw error;
  }
}
