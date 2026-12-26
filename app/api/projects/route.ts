import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { projectAssets, projects } from '@/db/schema';
import { ensureCloudHikeUser } from '@/lib/account';
import { getProjectStorageBucket, createProjectObjectKey, deleteProjectAsset, uploadProjectAsset } from '@/lib/project-storage';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';

export const runtime = 'nodejs';

const MAX_FILES = 5;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;
const ALLOWED_CONTENT_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
  'application/pdf', 'text/plain', 'text/markdown', 'application/json',
]);

export async function GET() {
  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) return NextResponse.json({ error: 'Sign in to view your projects.' }, { status: 401 });

  const userProjects = await db.select({
    id: projects.id,
    title: projects.title,
    prompt: projects.prompt,
    status: projects.status,
    createdAt: projects.createdAt,
  }).from(projects).where(eq(projects.userId, authenticated.identity.id)).orderBy(desc(projects.createdAt));

  return NextResponse.json({ projects: userProjects });
}

function isFile(value: FormDataEntryValue): value is File {
  return typeof value !== 'string' && typeof value.arrayBuffer === 'function';
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'Request origin could not be verified.' }, { status: 403 });
  }

  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) {
    return NextResponse.json({ error: 'Sign in to create a project.' }, { status: 401 });
  }

  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > MAX_TOTAL_BYTES + 512 * 1024) {
    return NextResponse.json({ error: 'The total upload must be 25 MB or less.' }, { status: 413 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Could not read the prompt and attached files.' }, { status: 400 });
  }

  const prompt = String(formData.get('prompt') ?? '').trim();
  if (!prompt || prompt.length > 4000) {
    return NextResponse.json({ error: 'Enter a prompt between 1 and 4,000 characters.' }, { status: 400 });
  }

  const files = formData.getAll('assets').filter(isFile).filter((file) => file.size > 0);
  if (files.length > MAX_FILES) {
    return NextResponse.json({ error: 'Attach up to 5 reference files.' }, { status: 400 });
  }
  if (files.some((file) => file.size > MAX_FILE_BYTES)) {
    return NextResponse.json({ error: 'Each reference file must be 8 MB or less.' }, { status: 413 });
  }
  if (files.reduce((total, file) => total + file.size, 0) > MAX_TOTAL_BYTES) {
    return NextResponse.json({ error: 'The total upload must be 25 MB or less.' }, { status: 413 });
  }
  if (files.some((file) => !ALLOWED_CONTENT_TYPES.has(file.type))) {
    return NextResponse.json({ error: 'Use image, PDF, plain text, Markdown, or JSON reference files.' }, { status: 415 });
  }

  const projectId = randomUUID();
  const createdAssets = files.map((file) => {
    const assetId = randomUUID();
    return {
      id: assetId,
      projectId,
      userId: authenticated.identity.id,
      objectKey: createProjectObjectKey(authenticated.identity.id, projectId, assetId, file.name),
      fileName: file.name.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 180) || 'reference-asset',
      contentType: file.type,
      size: file.size,
      file,
    };
  });

  let bucket: string;
  try {
    bucket = getProjectStorageBucket();
  } catch {
    return NextResponse.json({ error: 'CloudHike Storage is not configured. Please try again later.' }, { status: 503 });
  }

  const uploadedKeys: string[] = [];
  try {
    const localUser = await ensureCloudHikeUser(authenticated.identity);
    for (const asset of createdAssets) {
      await uploadProjectAsset(bucket, asset.objectKey, asset.file, asset.contentType);
      uploadedKeys.push(asset.objectKey);
    }

    await db.transaction(async (transaction) => {
      await transaction.insert(projects).values({
        id: projectId,
        userId: authenticated.identity.id,
        title: prompt.split(/[.!?\n]/)[0].slice(0, 100) || 'Untitled project',
        prompt,
        status: 'created',
      });
      if (createdAssets.length > 0) {
        await transaction.insert(projectAssets).values(createdAssets.map(({ file: _file, ...asset }) => asset));
      }
    });

    return NextResponse.json({
      project: {
        id: projectId,
        status: 'created',
        title: prompt.split(/[.!?\n]/)[0].slice(0, 100) || 'Untitled project',
        assetCount: createdAssets.length,
        credits: localUser.credits,
      },
    }, { status: 201 });
  } catch {
    await Promise.allSettled(uploadedKeys.map((key) => deleteProjectAsset(bucket, key)));
    return NextResponse.json({ error: 'We could not create your project. Your references were not saved; please try again.' }, { status: 503 });
  }
}
