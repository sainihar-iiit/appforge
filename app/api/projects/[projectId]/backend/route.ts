import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { cloudHikeConnections, projectBackends, projects } from '@/db/schema';
import { getGeneratedAppApiBaseUrl } from '@/lib/cloudhike-app-runtime';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';

export const runtime = 'nodejs';

type RouteParams = { params: Promise<{ projectId: string }> };

export async function GET(_request: NextRequest, { params }: RouteParams) {
  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) return NextResponse.json({ error: 'Sign in to view backend settings.' }, { status: 401 });

  const { projectId } = await params;
  const [project] = await db.select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, authenticated.identity.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });

  const [connection] = await db.select({ userId: cloudHikeConnections.userId })
    .from(cloudHikeConnections)
    .where(eq(cloudHikeConnections.userId, authenticated.identity.id))
    .limit(1);
  const [setup] = await db.select({
    services: projectBackends.services,
    status: projectBackends.status,
    dataModel: projectBackends.dataModel,
    authUrl: projectBackends.authUrl,
    authPublishableKey: projectBackends.authPublishableKey,
  })
    .from(projectBackends)
    .where(eq(projectBackends.projectId, projectId))
    .limit(1);
  const apiBaseUrl = setup?.status === 'ready' ? getGeneratedAppApiBaseUrl() : null;
  const runtimeError = setup?.status === 'ready' && (
    !apiBaseUrl
    || !setup.dataModel
    || !setup.authUrl
    || !setup.authPublishableKey
  ) ? 'Backend services are ready, but the generated app runtime configuration is incomplete. Check NEXT_PUBLIC_APP_URL and CloudHike Auth settings.' : null;

  return NextResponse.json({
    connected: Boolean(connection),
    setup: setup ? {
      ...setup,
      apiBaseUrl,
      authUrl: setup.status === 'ready' ? setup.authUrl : null,
      authPublishableKey: setup.status === 'ready' ? setup.authPublishableKey : null,
      runtimeError,
    } : null,
  }, { headers: { 'Cache-Control': 'no-store' } });
}

