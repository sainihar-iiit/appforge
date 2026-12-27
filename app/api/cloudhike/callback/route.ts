import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { cloudHikeConnections, projects } from '@/db/schema';
import {
  CLOUDHIKE_STATE_COOKIE,
  encryptCloudHikeToken,
  getCloudHikeRedirectUri,
  verifyOAuthState,
} from '@/lib/cloudhike-backend';
import { getAuthenticatedCloudHikeUser } from '@/lib/require-user';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const authenticated = await getAuthenticatedCloudHikeUser();
  if (!authenticated) return NextResponse.json({ error: 'Sign in to connect a CloudHike account.' }, { status: 401 });

  const cookieStore = await cookies();
  const storedState = cookieStore.get(CLOUDHIKE_STATE_COOKIE)?.value;
  const oauthState = verifyOAuthState(
    storedState,
    request.nextUrl.searchParams.get('state'),
    authenticated.identity.id,
  );
  if (!oauthState) return NextResponse.json({ error: 'CloudHike connection could not be verified. Please start again.' }, { status: 400 });

  if (request.nextUrl.searchParams.get('error')) return redirectToWorkspace(oauthState.projectId, 'error', request);

  const code = request.nextUrl.searchParams.get('code');
  if (!code || code.length > 4096 || /\s/.test(code)) return redirectToWorkspace(oauthState.projectId, 'error', request);

  try {
    const [project] = await db.select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, oauthState.projectId), eq(projects.userId, authenticated.identity.id)))
      .limit(1);
    if (!project) return redirectToWorkspace(oauthState.projectId, 'error', request);

    const clientId = process.env.CLOUDHIKE_CLIENT_ID?.trim();
    const clientSecret = process.env.CLOUDHIKE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) throw new Error('CloudHike Connect is not configured.');

    const tokenResponse = await fetch('https://cloudhike.dev/api/connect/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        redirect_uri: getCloudHikeRedirectUri(),
        client_id: clientId,
        client_secret: clientSecret,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    const payload = await tokenResponse.json().catch(() => ({})) as { access_token?: unknown };
    if (!tokenResponse.ok || typeof payload.access_token !== 'string' || payload.access_token.length < 16 || payload.access_token.length > 8192 || /\s/.test(payload.access_token)) {
      return redirectToWorkspace(oauthState.projectId, 'error', request);
    }

    const encryptedToken = encryptCloudHikeToken(payload.access_token);
    await db.insert(cloudHikeConnections).values({
      userId: authenticated.identity.id,
      ...encryptedToken,
    }).onConflictDoUpdate({
      target: cloudHikeConnections.userId,
      set: { ...encryptedToken, updatedAt: new Date() },
    });

    return redirectToWorkspace(oauthState.projectId, 'connected', request);
  } catch {
    return redirectToWorkspace(oauthState.projectId, 'error', request);
  }
}

function redirectToWorkspace(projectId: string, result: 'connected' | 'error', request: NextRequest) {
  const url = new URL(getCloudHikeRedirectUri());
  url.pathname = `/workspace/${encodeURIComponent(projectId)}`;
  url.search = '';
  url.searchParams.set('backend', result);
  const response = NextResponse.redirect(url);
  response.cookies.set(CLOUDHIKE_STATE_COOKIE, '', {
    httpOnly: true,
    secure: request.nextUrl.protocol === 'https:' || process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/cloudhike/callback',
    maxAge: 0,
  });
  return response;
}
