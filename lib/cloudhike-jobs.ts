import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const jobRunSchema = z.object({
  id: z.string().min(1),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
}).passthrough();

export type CloudHikeJobRun = z.infer<typeof jobRunSchema>;

function localHostname(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1') return true;
  const octets = host.split('.').map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  return octets[0] === 10
    || octets[0] === 127
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168)
    || (octets[0] === 169 && octets[1] === 254);
}

function appWorkerUrl(projectId: string) {
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configuredUrl) throw new Error('NEXT_PUBLIC_APP_URL is required for CloudHike Jobs.');

  let appUrl: URL;
  try {
    appUrl = new URL(configuredUrl);
  } catch {
    throw new Error('NEXT_PUBLIC_APP_URL must be a valid public HTTPS URL for CloudHike Jobs.');
  }

  if (appUrl.protocol !== 'https:' || localHostname(appUrl.hostname)) {
    throw new Error('CloudHike Jobs needs NEXT_PUBLIC_APP_URL to be a publicly reachable HTTPS address.');
  }

  return new URL(`/api/projects/${encodeURIComponent(projectId)}/agent`, appUrl.origin).toString();
}

function jobsApiConfiguration() {
  const configuredUrl = process.env.JOBS_API_URL?.trim();
  const apiKey = process.env.JOBS_API_KEY?.trim();
  if (!configuredUrl || !apiKey) throw new Error('JOBS_API_URL and JOBS_API_KEY must be configured.');

  let apiUrl: URL;
  try {
    apiUrl = new URL(configuredUrl);
  } catch {
    throw new Error('JOBS_API_URL must be a valid HTTPS URL.');
  }
  if (apiUrl.protocol !== 'https:' || apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash) {
    throw new Error('JOBS_API_URL must be a valid HTTPS URL without credentials or query parameters.');
  }

  return {
    apiBase: configuredUrl.replace(/\/+$/, ''),
    apiKey,
  };
}

export function getScreenGenerationWorkerUrl(projectId: string) {
  if (process.env.NODE_ENV === 'development') {
    const configuredUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
    try {
      const appUrl = new URL(configuredUrl || '');
      if (appUrl.protocol !== 'https:' || localHostname(appUrl.hostname)) return null;
    } catch {
      return null;
    }
  }
  return appWorkerUrl(projectId);
}

export async function startCloudHikeScreenRun(
  workerUrl: string,
  payload: { projectId: string; userId: string; generationId: string },
) {
  const { apiBase, apiKey } = jobsApiConfiguration();
  const response = await fetch(`${apiBase}/runs`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
    },
    body: JSON.stringify({
      url: workerUrl,
      method: 'POST',
      body: payload,
      timeoutSeconds: 300,
      retries: 0,
      callbackUrl: null,
      storeResponse: true,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`CloudHike Jobs could not start this run (HTTP ${response.status}).`);
  }

  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error('CloudHike Jobs returned an unreadable run response.');
  }

  const parsed = jobRunSchema.safeParse(result);
  if (!parsed.success || !['queued', 'running'].includes(parsed.data.status)) {
    throw new Error('CloudHike Jobs returned an invalid run response.');
  }
  return parsed.data;
}

export async function getCloudHikeScreenRun(runId: string) {
  const { apiBase, apiKey } = jobsApiConfiguration();
  const response = await fetch(`${apiBase}/runs/${encodeURIComponent(runId)}`, {
    headers: { 'x-api-key': apiKey },
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    throw new Error(`CloudHike Jobs could not read this run (HTTP ${response.status}).`);
  }

  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error('CloudHike Jobs returned an unreadable run status.');
  }
  const parsed = jobRunSchema.safeParse(result);
  if (!parsed.success) throw new Error('CloudHike Jobs returned an invalid run status.');
  return parsed.data;
}

export function verifyCloudHikeJobRequest(rawBody: string, signature: string | null) {
  const apiKey = process.env.JOBS_API_KEY?.trim();
  if (!apiKey || !signature) return false;

  const fields = new Map(signature.split(',').map((field) => {
    const separator = field.indexOf('=');
    return separator < 0
      ? [field.trim(), '']
      : [field.slice(0, separator).trim(), field.slice(separator + 1).trim()];
  }));
  const timestamp = fields.get('t');
  const providedSignature = fields.get('v1');
  if (!timestamp || !/^\d+$/.test(timestamp) || !providedSignature || !/^[0-9a-f]{64}$/i.test(providedSignature)) return false;

  const timestampSeconds = Number(timestamp);
  if (!Number.isSafeInteger(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) return false;

  const expectedSignature = createHmac('sha256', apiKey).update(`${timestamp}.${rawBody}`).digest();
  const suppliedSignature = Buffer.from(providedSignature, 'hex');
  return expectedSignature.length === suppliedSignature.length && timingSafeEqual(expectedSignature, suppliedSignature);
}
