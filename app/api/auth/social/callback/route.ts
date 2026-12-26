import { NextRequest, NextResponse } from 'next/server';
import { registerCloudHikeUser } from '@/lib/account';
import {
  authCookieOptions,
  cloudHikeAuthRequest,
  normalizeIdentity,
  publicAuthError,
  SESSION_COOKIE,
} from '@/lib/cloudhike-server';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'The provider sign-in response was incomplete.' }, { status: 400 });
  }

  const token = (body as Record<string, unknown> | null)?.token;
  if (typeof token !== 'string' || token.length < 16 || token.length > 4096 || /\s/.test(token)) {
    return NextResponse.json({ error: 'The provider sign-in response was invalid. Please try again.' }, { status: 400 });
  }

  try {
    // Verify the fragment token with CloudHike before creating a local session or account.
    const { response, payload } = await cloudHikeAuthRequest('get-session', { token });
    if (!response.ok) {
      return NextResponse.json({ error: publicAuthError(payload, 'We could not verify your provider sign-in. Please try again.') }, { status: response.status });
    }

    const identity = normalizeIdentity(payload);
    if (!identity) {
      return NextResponse.json({ error: 'The provider did not return a usable account. Please try another sign-in method.' }, { status: 502 });
    }

    let credits: number;
    try {
      credits = await registerCloudHikeUser(identity);
    } catch {
      return NextResponse.json({ error: 'You are signed in, but we could not finish setting up your workspace. Please try again shortly.' }, { status: 503 });
    }

    const result = NextResponse.json({ user: { ...identity, credits } });
    result.cookies.set(SESSION_COOKIE, token, authCookieOptions(request.nextUrl.protocol === 'https:' || process.env.NODE_ENV === 'production'));
    return result;
  } catch {
    return NextResponse.json({ error: 'The provider sign-in service is temporarily unavailable.' }, { status: 502 });
  }
}
