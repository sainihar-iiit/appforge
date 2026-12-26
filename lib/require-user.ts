import 'server-only';

import { cookies } from 'next/headers';
import { cloudHikeAuthRequest, normalizeIdentity, SESSION_COOKIE } from '@/lib/cloudhike-server';

export async function getAuthenticatedCloudHikeUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  try {
    const { response, payload } = await cloudHikeAuthRequest('get-session', { token });
    if (!response.ok) return null;
    const identity = normalizeIdentity(payload);
    return identity ? { identity, token } : null;
  } catch {
    return null;
  }
}
