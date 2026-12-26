import { NextRequest, NextResponse } from 'next/server';
import { getUserCredits } from '@/lib/account';
import { cloudHikeAuthRequest, normalizeIdentity, SESSION_COOKIE } from '@/lib/cloudhike-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return NextResponse.json({ user: null }, { headers: { 'cache-control': 'no-store' } });

  try {
    const { response, payload } = await cloudHikeAuthRequest('get-session', { token });
    if (!response.ok) {
      const result = NextResponse.json({ user: null }, { headers: { 'cache-control': 'no-store' } });
      if (response.status === 401 || response.status === 403 || response.status === 404) result.cookies.delete(SESSION_COOKIE);
      return result;
    }

    const identity = normalizeIdentity(payload);
    if (!identity) {
      const result = NextResponse.json({ user: null }, { headers: { 'cache-control': 'no-store' } });
      result.cookies.delete(SESSION_COOKIE);
      return result;
    }

    let credits: number | null = null;
    try {
      credits = await getUserCredits(identity.id);
    } catch {
      // Preserve the remote session while the database is recovering.
    }

    return NextResponse.json({ user: { ...identity, credits } }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ user: null }, { headers: { 'cache-control': 'no-store' } });
  }
}
