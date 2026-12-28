import 'server-only';

export type ExpoPreviewRunnerStatus = {
  status: 'starting' | 'ready' | 'error' | 'idle';
  url: string | null;
  message: string;
};

export class ExpoPreviewRunnerError extends Error {
  constructor(message: string, readonly statusCode = 502) {
    super(message);
  }
}

export function getExpoPreviewRunnerConfig() {
  const endpoint = process.env.EXPO_PREVIEW_RUNNER_URL?.trim();
  const token = process.env.EXPO_PREVIEW_RUNNER_TOKEN?.trim();
  if (!endpoint && !token) return null;
  if (!endpoint || !token || token.length < 32) {
    throw new ExpoPreviewRunnerError('Expo preview is not configured correctly. Set the runner URL and a token of at least 32 characters.', 503);
  }

  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new ExpoPreviewRunnerError('EXPO_PREVIEW_RUNNER_URL must be a valid HTTPS URL.', 503);
  }
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !localHttp)
    || !url.hostname
    || url.username
    || url.password
    || url.search
    || url.hash
  ) {
    throw new ExpoPreviewRunnerError('EXPO_PREVIEW_RUNNER_URL must use HTTPS outside localhost and must not include credentials or query parameters.', 503);
  }
  return { baseUrl: `${url.origin}${url.pathname.replace(/\/$/, '')}`, token };
}

export async function requestExpoPreviewRunner(
  projectId: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  operation: '' | 'start' | 'files',
  files?: Array<{ path: string; content: string }>,
) {
  const config = getExpoPreviewRunnerConfig();
  if (!config) throw new ExpoPreviewRunnerError('Expo preview service is not configured yet.', 503);

  const path = `/projects/${encodeURIComponent(projectId)}${operation ? `/${operation}` : ''}`;
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.token}`,
        ...(files ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(files ? { body: JSON.stringify({ files }) } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ExpoPreviewRunnerError('The Expo preview runner could not be reached. Check its URL and availability.', 502);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ExpoPreviewRunnerError('The Expo preview runner returned an unreadable response.', 502);
  }
  if (!payload || typeof payload !== 'object') {
    throw new ExpoPreviewRunnerError('The Expo preview runner returned an invalid response.', 502);
  }

  const data = payload as Record<string, unknown>;
  if (!response.ok) {
    const message = typeof data.error === 'string' ? data.error : 'The Expo preview runner rejected the request.';
    if (response.status === 404 && method !== 'POST') {
      return { statusCode: 404, payload: { status: 'idle', url: null, message: 'Expo preview is stopped.' } satisfies ExpoPreviewRunnerStatus };
    }
    throw new ExpoPreviewRunnerError(message, response.status);
  }

  if (
    !['starting', 'ready', 'error', 'idle'].includes(data.status as string)
    || (data.url !== null && typeof data.url !== 'string')
    || typeof data.message !== 'string'
    || data.message.length > 500
  ) {
    throw new ExpoPreviewRunnerError('The Expo preview runner returned an invalid status.', 502);
  }
  const status = data.status as ExpoPreviewRunnerStatus['status'];
  const previewUrl = typeof data.url === 'string' ? data.url : null;
  if ((status === 'ready' && (!previewUrl || previewUrl.length > 2048 || !previewUrl.startsWith('exp://'))) || (status !== 'ready' && previewUrl)) {
    throw new ExpoPreviewRunnerError('The Expo preview runner returned an invalid QR code URL.', 502);
  }
  return {
    statusCode: response.status,
    payload: { status, url: previewUrl, message: data.message } satisfies ExpoPreviewRunnerStatus,
  };
}
