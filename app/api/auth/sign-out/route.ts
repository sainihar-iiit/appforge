import { NextRequest, NextResponse } from 'next/server';
import { cloudHikeAuthRequest, SESSION_COOKIE } from '@/lib/cloudhike-server';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token) {
    try {
      await cloudHikeAuthRequest('sign-out', { method: 'POST', token, body: {} });
    } catch {
      // Always clear the local session even if the remote sign-out is unavailable.
    }
  }
  const result = NextResponse.json({ ok: true });
  result.cookies.delete(SESSION_COOKIE);
  return result;
}
