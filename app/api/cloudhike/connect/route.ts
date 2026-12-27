import { NextRequest, NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { projects } from '@/db/schema';
import {
  createOAuthState,
  CLOUDHIKE_STATE_COOKIE,
  CLOUDHIKE_STATE_TTL_SECONDS,
  ensureCloudHikeTokenEncryptionKey,
  getCloudHikeRedirectUri,
} from '@/lib/cloudhike-backend';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  let appOrigin: string;
  try {
    appOrigin = new URL(getCloudHikeRedirectUri()).origin;
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'CloudHike callback URL is not configured.',
    }, { status: 503 });
  }
  if (!origin || origin !== appOrigin) {
    return NextResponse.json({ error: 'Request origin could not be verified.' }, { status: 403 });
  }

  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) return NextResponse.json({ error: 'Sign in to connect a CloudHike account.' }, { status: 401 });

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Choose a valid project before connecting CloudHike.' }, { status: 400 });
  }
  const projectId = String(formData.get('projectId') ?? '').trim();
  if (!projectId || projectId.length > 100) {
    return NextResponse.json({ error: 'Choose a valid project before connecting CloudHike.' }, { status: 400 });
  }

  const [project] = await db.select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, authenticated.identity.id)))
    .limit(1);
  if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });

  try {
    const { clientId } = getCloudHikeCredentials();
    ensureCloudHikeTokenEncryptionKey();
    const redirectUri = getCloudHikeRedirectUri();
    const { nonce, cookieValue } = createOAuthState(authenticated.identity.id, projectId);
    const authorizeUrl = new URL('https://cloudhike.dev/connect');
    authorizeUrl.searchParams.set('client_id', clientId);
    authorizeUrl.searchParams.set('redirect_uri', redirectUri);
    authorizeUrl.searchParams.set('state', nonce);

    const response = NextResponse.redirect(authorizeUrl);
    response.cookies.set(CLOUDHIKE_STATE_COOKIE, cookieValue, {
      httpOnly: true,
      secure: request.nextUrl.protocol === 'https:' || process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/cloudhike/callback',
      maxAge: CLOUDHIKE_STATE_TTL_SECONDS,
    });
    return response;
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'CloudHike Connect is not configured.',
    }, { status: 503 });
  }
}

function getCloudHikeCredentials() {
  const clientId = process.env.CLOUDHIKE_CLIENT_ID?.trim();
  const clientSecret = process.env.CLOUDHIKE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) throw new Error('CloudHike Connect is not configured. Set CLOUDHIKE_CLIENT_ID and CLOUDHIKE_CLIENT_SECRET.');
  return { clientId };
}
