import 'server-only';

import postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { projectBackends } from '@/db/schema';
import { decryptCloudHikeSecret } from '@/lib/cloudhike-backend';
import { validateAppDataModel } from '@/lib/app-data-model';
import { normalizeIdentity } from '@/lib/cloudhike-server';
import type { AppDataModel } from '@/lib/project-agent-types';

export class GeneratedAppAuthorizationError extends Error {}
export class GeneratedAppRuntimeError extends Error {}

export function getGeneratedAppApiBaseUrl() {
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configuredUrl) return null;
  try {
    const url = new URL(configuredUrl);
    if (
      !['https:', 'http:'].includes(url.protocol)
      || !url.hostname
      || url.username
      || url.password
      || (url.pathname !== '' && url.pathname !== '/')
      || url.search
      || url.hash
    ) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export type GeneratedAppRuntime = {
  databaseUrl: string;
  authUrl: string;
  authPublishableKey: string;
  dataModel: AppDataModel;
  userId: string;
};

export async function resolveGeneratedAppRuntime(projectId: string, accessToken: string): Promise<GeneratedAppRuntime> {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) throw new GeneratedAppRuntimeError('This app backend is not available.');
  if (accessToken.length < 16 || accessToken.length > 8192 || /\s/.test(accessToken)) {
    throw new GeneratedAppAuthorizationError('Sign in to access this app data.');
  }

  const [backend] = await db.select({
    dataModel: projectBackends.dataModel,
    encryptedDatabaseUrl: projectBackends.encryptedDatabaseUrl,
    databaseUrlIv: projectBackends.databaseUrlIv,
    databaseUrlTag: projectBackends.databaseUrlTag,
    authUrl: projectBackends.authUrl,
    authPublishableKey: projectBackends.authPublishableKey,
    status: projectBackends.status,
  })
    .from(projectBackends)
    .where(eq(projectBackends.projectId, projectId))
    .limit(1);

  if (
    !backend
    || backend.status !== 'ready'
    || !backend.dataModel
    || !backend.encryptedDatabaseUrl
    || !backend.databaseUrlIv
    || !backend.databaseUrlTag
    || !backend.authUrl
    || !backend.authPublishableKey
    || !validateAppDataModel(backend.dataModel)
  ) {
    throw new GeneratedAppRuntimeError('This app backend is not ready yet.');
  }

  const databaseUrl = decryptCloudHikeSecret({
    ciphertext: backend.encryptedDatabaseUrl,
    iv: backend.databaseUrlIv,
    tag: backend.databaseUrlTag,
  });
  validateDatabaseUrl(databaseUrl);
  validateAuthUrl(backend.authUrl);

  let authResponse: Response;
  try {
    const authBase = new URL(backend.authUrl);
    authResponse = await fetch(new URL('get-session', `${authBase.toString().replace(/\/$/, '')}/`), {
      headers: {
        'x-api-key': backend.authPublishableKey,
        authorization: `Bearer ${accessToken}`,
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new GeneratedAppRuntimeError('CloudHike Auth is temporarily unavailable.');
  }

  if ([401, 403, 404].includes(authResponse.status)) {
    throw new GeneratedAppAuthorizationError('Your app session has expired. Sign in again.');
  }
  if (!authResponse.ok) throw new GeneratedAppRuntimeError('CloudHike Auth could not verify this app session.');

  let payload: Record<string, unknown>;
  try {
    payload = await authResponse.json() as Record<string, unknown>;
  } catch {
    throw new GeneratedAppRuntimeError('CloudHike Auth returned an unreadable session.');
  }
  const identity = normalizeIdentity(payload);
  if (!identity) throw new GeneratedAppAuthorizationError('Sign in to access this app data.');

  return {
    databaseUrl,
    authUrl: backend.authUrl,
    authPublishableKey: backend.authPublishableKey,
    dataModel: backend.dataModel,
    userId: identity.id,
  };
}

export function createGeneratedAppDatabase(databaseUrl: string) {
  validateDatabaseUrl(databaseUrl);
  return postgres(databaseUrl, {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 10,
    ssl: 'require',
  });
}

function validateAuthUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !isCloudHikeHost(url.hostname)) {
    throw new GeneratedAppRuntimeError('The CloudHike Auth URL is invalid.');
  }
}

function validateDatabaseUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new GeneratedAppRuntimeError('The CloudHike database connection is invalid.');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !isCloudHikeHost(url.hostname)) {
    throw new GeneratedAppRuntimeError('The CloudHike database connection is invalid.');
  }
}

function isCloudHikeHost(hostname: string) {
  return hostname === 'cloudhike.dev' || hostname.endsWith('.cloudhike.dev');
}
