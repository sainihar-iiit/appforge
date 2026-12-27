import 'server-only';

import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { CLOUDHIKE_SERVICES, type CloudHikeService } from '@/lib/cloudhike-services';

export { CLOUDHIKE_SERVICES, type CloudHikeService } from '@/lib/cloudhike-services';

export const CLOUDHIKE_MCP_URL = 'https://cloudhike.dev/api/mcp';
export const CLOUDHIKE_STATE_COOKIE = 'appforge_cloudhike_connect_state';
export const CLOUDHIKE_STATE_TTL_SECONDS = 10 * 60;

type OAuthState = {
  nonce: string;
  userId: string;
  projectId: string;
};

function getClientCredentials() {
  const clientId = process.env.CLOUDHIKE_CLIENT_ID?.trim();
  const clientSecret = process.env.CLOUDHIKE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) throw new Error('CloudHike Connect is not configured. Set CLOUDHIKE_CLIENT_ID and CLOUDHIKE_CLIENT_SECRET.');
  return { clientId, clientSecret };
}

export function getCloudHikeRedirectUri() {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!appUrl) throw new Error('NEXT_PUBLIC_APP_URL is required to configure the CloudHike callback URL.');

  const url = new URL(appUrl);
  const isLocalHost = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalHost))) {
    throw new Error('NEXT_PUBLIC_APP_URL must be an HTTPS URL, except for localhost development.');
  }
  url.pathname = '/api/cloudhike/callback';
  url.search = '';
  url.hash = '';
  return url.toString();
}

export function createOAuthState(userId: string, projectId: string) {
  const { clientSecret } = getClientCredentials();
  const state: OAuthState = { nonce: randomBytes(32).toString('base64url'), userId, projectId };
  const payload = Buffer.from(JSON.stringify(state)).toString('base64url');
  const signature = createHmac('sha256', clientSecret).update(payload).digest('base64url');
  return { nonce: state.nonce, cookieValue: `${payload}.${signature}` };
}

export function verifyOAuthState(cookieValue: string | undefined, state: string | null, userId: string): OAuthState | null {
  if (!cookieValue || !state) return null;
  const separator = cookieValue.lastIndexOf('.');
  if (separator <= 0) return null;

  const payload = cookieValue.slice(0, separator);
  const signature = cookieValue.slice(separator + 1);
  const { clientSecret } = getClientCredentials();
  const expected = createHmac('sha256', clientSecret).update(payload).digest();
  let supplied: Buffer;
  try {
    supplied = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;

  let parsed: OAuthState;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as OAuthState;
  } catch {
    return null;
  }

  const suppliedState = Buffer.from(state);
  const expectedState = Buffer.from(parsed.nonce);
  if (
    parsed.userId !== userId
    || !parsed.projectId
    || !parsed.nonce
    || suppliedState.length !== expectedState.length
    || !timingSafeEqual(suppliedState, expectedState)
  ) return null;

  return parsed;
}

function getEncryptionKey() {
  const encoded = process.env.CLOUDHIKE_TOKEN_ENCRYPTION_KEY?.trim() ?? '';
  if (!/^[a-fA-F0-9]{64}$/.test(encoded)) {
    throw new Error('CLOUDHIKE_TOKEN_ENCRYPTION_KEY must be a 32-byte key encoded as 64 hexadecimal characters.');
  }
  return Buffer.from(encoded, 'hex');
}

export function ensureCloudHikeTokenEncryptionKey() {
  getEncryptionKey();
}

export function encryptCloudHikeToken(token: string) {
  const secret = encryptCloudHikeSecret(token);
  return {
    encryptedAccessToken: secret.ciphertext,
    accessTokenIv: secret.iv,
    accessTokenTag: secret.tag,
  };
}

export function encryptCloudHikeSecret(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
  };
}

export function decryptCloudHikeToken(connection: {
  encryptedAccessToken: string;
  accessTokenIv: string;
  accessTokenTag: string;
}) {
  return decryptCloudHikeSecret({
    ciphertext: connection.encryptedAccessToken,
    iv: connection.accessTokenIv,
    tag: connection.accessTokenTag,
  });
}

export function decryptCloudHikeSecret(secret: { ciphertext: string; iv: string; tag: string }) {
  const decipher = createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(secret.iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(secret.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(secret.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export function isCloudHikeService(value: unknown): value is CloudHikeService {
  return typeof value === 'string' && CLOUDHIKE_SERVICES.some((service) => service === value);
}
