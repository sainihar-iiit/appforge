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
    return NextResponse.json({ error: 'Please enter your name, email, and password.' }, { status: 400 });
  }

  const values = body as Record<string, unknown>;
  const name = typeof values?.name === 'string' ? values.name.trim() : '';
  const email = typeof values?.email === 'string' ? values.email.trim().toLowerCase() : '';
  const password = typeof values?.password === 'string' ? values.password : '';
  if (name.length < 1 || name.length > 100) {
    return NextResponse.json({ error: 'Enter a name between 1 and 100 characters.' }, { status: 400 });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }
  if (password.length < 8 || password.length > 128) {
    return NextResponse.json({ error: 'Your password must be between 8 and 128 characters.' }, { status: 400 });
  }

  try {
    const { response, payload } = await cloudHikeAuthRequest('sign-up/email', {
      method: 'POST',
      body: { name, email, password },
    });
    if (!response.ok) {
      return NextResponse.json({ error: publicAuthError(payload, 'We could not create your account. Please try again.') }, { status: response.status });
    }

    const token = typeof payload.token === 'string' ? payload.token : '';
    const identity = normalizeIdentity(payload);
    if (!token || !identity) {
      return NextResponse.json({ error: 'The sign-up service returned an unexpected response. Please try again.' }, { status: 502 });
    }

    let credits: number;
    try {
      credits = await registerCloudHikeUser(identity);
    } catch {
      return NextResponse.json({ error: 'Your account was created, but we could not finish setting up your workspace. Please sign in again shortly.' }, { status: 503 });
    }

    const result = NextResponse.json({ user: { ...identity, credits } });
    result.cookies.set(SESSION_COOKIE, token, authCookieOptions(request.nextUrl.protocol === 'https:' || process.env.NODE_ENV === 'production'));
    return result;
  } catch {
    return NextResponse.json({ error: 'The sign-up service is temporarily unavailable. Please try again.' }, { status: 502 });
  }
}
