import { NextRequest, NextResponse } from 'next/server';
import { getUserCredits } from '@/lib/account';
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
    return NextResponse.json({ error: 'Enter your email and password.' }, { status: 400 });
  }

  const values = body as Record<string, unknown>;
  const email = typeof values?.email === 'string' ? values.email.trim().toLowerCase() : '';
  const password = typeof values?.password === 'string' ? values.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !password || password.length > 128) {
    return NextResponse.json({ error: 'Enter a valid email address and password.' }, { status: 400 });
  }

  try {
    const { response, payload } = await cloudHikeAuthRequest('sign-in/email', {
      method: 'POST',
      body: { email, password },
    });
    if (!response.ok) {
      return NextResponse.json({ error: publicAuthError(payload, 'We could not sign you in. Check your details and try again.') }, { status: response.status });
    }

    const token = typeof payload.token === 'string' ? payload.token : '';
    const identity = normalizeIdentity(payload);
    if (!token || !identity) {
      return NextResponse.json({ error: 'The sign-in service returned an unexpected response. Please try again.' }, { status: 502 });
    }

    let credits: number | null = null;
    try {
      credits = await getUserCredits(identity.id);
    } catch {
      // A valid CloudHike session should still be usable if the local credits query is temporarily unavailable.
    }

    const result = NextResponse.json({ user: { ...identity, credits } });
    result.cookies.set(SESSION_COOKIE, token, authCookieOptions(request.nextUrl.protocol === 'https:' || process.env.NODE_ENV === 'production'));
    return result;
  } catch {
    return NextResponse.json({ error: 'The sign-in service is temporarily unavailable. Please try again.' }, { status: 502 });
  }
}
