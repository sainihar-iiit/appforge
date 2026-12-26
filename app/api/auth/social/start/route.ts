import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

const providers = new Set(['google', 'github']);

export async function GET(request: NextRequest) {
  const provider = request.nextUrl.searchParams.get('provider')?.toLowerCase() ?? '';
  if (!providers.has(provider)) {
    return NextResponse.json({ error: 'Choose Google or GitHub to continue.' }, { status: 400 });
  }

  const authUrl = process.env.AUTH_URL;
  if (!authUrl) {
    return NextResponse.json({ error: 'CloudHike authentication is not configured.' }, { status: 503 });
  }

  try {
    const baseUrl = new URL(authUrl);
    if (baseUrl.protocol !== 'https:' && !['localhost', '127.0.0.1', '::1'].includes(baseUrl.hostname)) {
      return NextResponse.json({ error: 'CloudHike AUTH_URL must use HTTPS.' }, { status: 503 });
    }

    // Always return to this app's root (an allowlisted URL configured in CloudHike).
    const returnTo = new URL('/', request.nextUrl.origin).toString();
    const destination = new URL(`social/${provider}`, `${baseUrl.toString().replace(/\/$/, '')}/`);
    destination.searchParams.set('to', returnTo);

    return NextResponse.redirect(destination, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'The CloudHike authentication URL is invalid.' }, { status: 503 });
  }
}
