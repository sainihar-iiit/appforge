import { and, eq } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { projectBackends } from '@/db/schema';
import { getGeneratedAppApiBaseUrl } from '@/lib/cloudhike-app-runtime';
import { validateAppDataModel } from '@/lib/app-data-model';
import { buildWorkspaceProjectFiles, type GeneratedAppBackendConfig } from '@/lib/generated-app-files';
import { applyExpoPreviewFileOverrides } from '@/lib/expo-preview-source';
import {
  ExpoPreviewRunnerError,
  getExpoPreviewRunnerConfig,
  requestExpoPreviewRunner,
} from '@/lib/expo-preview-runner';
import { getOwnedProject } from '@/lib/project-agent-state';
import { DEFAULT_THEME_PACKAGE } from '@/lib/project-agent-types';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';

export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ projectId: string }> };
const commandSchema = z.object({ action: z.enum(['start', 'sync', 'stop']) }).strict();

function unavailable(message: string, status = 503) {
  return NextResponse.json({ status: 'unavailable' as const, url: null, message }, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

function errorResponse(error: unknown) {
  if (error instanceof ExpoPreviewRunnerError) {
    return NextResponse.json({ status: 'error', url: null, message: error.message }, {
      status: error.statusCode,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  console.error('[expo-preview] Request failed', {
    errorName: error instanceof Error ? error.name : 'UnknownError',
  });
  return NextResponse.json({ status: 'error', url: null, message: 'The Expo preview could not be updated. Please try again.' }, {
    status: 500,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function getPreviewFiles(projectId: string, userId: string) {
  const project = await getOwnedProject(projectId, userId);
  if (!project) return { error: NextResponse.json({ error: 'Project not found.' }, { status: 404 }) };
  const state = project.agentState;
  if (state?.status !== 'completed' || !state.plan?.length) {
    return { error: NextResponse.json({ error: 'Generate all screens before starting an Expo preview.' }, { status: 409 }) };
  }

  const [backend] = await db.select({
    dataModel: projectBackends.dataModel,
    authUrl: projectBackends.authUrl,
    authPublishableKey: projectBackends.authPublishableKey,
    status: projectBackends.status,
  }).from(projectBackends).where(and(
    eq(projectBackends.projectId, projectId),
    eq(projectBackends.userId, userId),
  )).limit(1);

  const apiBaseUrl = getGeneratedAppApiBaseUrl();
  const backendConfig: GeneratedAppBackendConfig | undefined = (
    backend?.status === 'ready'
    && backend.dataModel
    && validateAppDataModel(backend.dataModel)
    && backend.authUrl
    && backend.authPublishableKey
    && apiBaseUrl
  ) ? {
    projectId,
    dataModel: backend.dataModel,
    authUrl: backend.authUrl,
    authPublishableKey: backend.authPublishableKey,
    apiBaseUrl,
  } : undefined;

  const files = buildWorkspaceProjectFiles(
    state.plan,
    state.generatedScreens,
    state.themePackage?.themes.length ? state.themePackage : DEFAULT_THEME_PACKAGE,
    project.title,
    backendConfig,
  ).filter((file) => file.content !== undefined);
  const withOverrides = applyExpoPreviewFileOverrides(files, state.generatedScreens, state.elementOverrides);
  return {
    files: withOverrides.map(({ path, content }) => ({ path, content: content ?? '' })),
  };
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) return NextResponse.json({ error: 'Sign in to access this project.' }, { status: 401 });

  const { projectId } = await params;
  const project = await getOwnedProject(projectId, authenticated.identity.id);
  if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  if (project.agentState?.status !== 'completed') {
    return NextResponse.json({ status: 'idle', url: null, message: 'Generate all screens before starting an Expo preview.' }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  try {
    if (!getExpoPreviewRunnerConfig()) {
      return unavailable('Expo preview service is not configured. Ask your AppForge administrator to configure the preview runner.');
    }
    const result = await requestExpoPreviewRunner(projectId, 'GET', '');
    return NextResponse.json(result.payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const origin = request.headers.get('origin');
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'Request origin could not be verified.' }, { status: 403 });
  }
  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) return NextResponse.json({ error: 'Sign in to access this project.' }, { status: 401 });

  const { projectId } = await params;
  const project = await getOwnedProject(projectId, authenticated.identity.id);
  if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Send a valid Expo preview action.' }, { status: 400 });
  }
  const parsedCommand = commandSchema.safeParse(body);
  if (!parsedCommand.success) {
    return NextResponse.json({ error: 'Choose start, sync, or stop for the Expo preview.' }, { status: 400 });
  }

  const { action } = parsedCommand.data;
  if (action !== 'stop') {
    try {
      const projectFiles = await getPreviewFiles(projectId, authenticated.identity.id);
      if ('error' in projectFiles) return projectFiles.error;
      if (!getExpoPreviewRunnerConfig()) {
        return unavailable('Expo preview service is not configured. Ask your AppForge administrator to configure the preview runner.');
      }
      const result = await requestExpoPreviewRunner(
        projectId,
        action === 'start' ? 'POST' : 'PUT',
        action === 'start' ? 'start' : 'files',
        projectFiles.files,
      );
      return NextResponse.json(result.payload, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  }

  try {
    if (!getExpoPreviewRunnerConfig()) {
      return NextResponse.json({ status: 'idle', url: null, message: 'Expo preview service is not configured.' }, {
        headers: { 'Cache-Control': 'no-store' },
      });
    }
    const result = await requestExpoPreviewRunner(projectId, 'DELETE', '');
    return NextResponse.json(result.payload, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(error);
  }
}
