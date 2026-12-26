import 'server-only';

export const SESSION_COOKIE = 'appforge_cloudhike_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export type CloudHikeIdentity = {
  id: string;
  name: string;
  email: string;
};

type CloudHikePayload = Record<string, unknown>;

export function authCookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}

export function normalizeIdentity(payload: CloudHikePayload): CloudHikeIdentity | null {
  const data = payload.data && typeof payload.data === 'object' ? payload.data as Record<string, unknown> : payload;
  const candidate = (data.user && typeof data.user === 'object' ? data.user : data) as Record<string, unknown>;
  if (typeof candidate.id !== 'string' || typeof candidate.email !== 'string') return null;
  return {
    id: candidate.id,
    email: candidate.email,
    name: typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name.trim() : candidate.email.split('@')[0],
  };
}

export async function cloudHikeAuthRequest(path: string, options: { method?: 'GET' | 'POST'; body?: Record<string, string>; token?: string } = {}) {
  const authUrl = process.env.AUTH_URL;
  const publishableKey = process.env.AUTH_PUBLISHABLE_KEY;
  if (!authUrl || !publishableKey) throw new Error('CloudHike authentication is not configured.');

  const baseUrl = new URL(authUrl);
  if (baseUrl.protocol !== 'https:' && !['localhost', '127.0.0.1', '::1'].includes(baseUrl.hostname)) {
    throw new Error('CloudHike AUTH_URL must use HTTPS.');
  }
  const headers: Record<string, string> = { 'x-api-key': publishableKey };
  if (options.body) headers['content-type'] = 'application/json';
  if (options.token) headers.authorization = `Bearer ${options.token}`;

  const response = await fetch(new URL(path.replace(/^\//, ''), `${baseUrl.toString().replace(/\/$/, '')}/`), {
    method: options.method ?? 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    cache: 'no-store',
  });
  const payload = await response.json().catch(() => ({})) as CloudHikePayload;
  return { response, payload };
}

export function publicAuthError(payload: CloudHikePayload, fallback: string) {
  const message = typeof payload.message === 'string'
    ? payload.message
    : typeof payload.error === 'string'
      ? payload.error
      : fallback;
  return message.slice(0, 220);
}
