import { createHmac } from 'node:crypto';

const IMAGEKIT_UPLOAD_URL = 'https://upload.imagekit.io/api/v1/files/upload';

export type ImageKitTransformOperation = 'edit' | 'change-background';

export class ImageKitError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'ImageKitError';
    this.statusCode = statusCode;
  }
}

export function getImageKitUrlEndpoint() {
  const configuredEndpoint = process.env.IMAGEKIT_URL_ENDPOINT?.trim();
  if (!configuredEndpoint) {
    throw new ImageKitError('ImageKit is not configured. Set IMAGEKIT_URL_ENDPOINT in your server environment.', 503);
  }

  let endpoint: URL;
  try {
    endpoint = new URL(configuredEndpoint);
  } catch {
    throw new ImageKitError('IMAGEKIT_URL_ENDPOINT must be a valid HTTPS URL.', 503);
  }

  if (
    endpoint.protocol !== 'https:'
    || endpoint.username
    || endpoint.password
    || endpoint.search
    || endpoint.hash
  ) {
    throw new ImageKitError('IMAGEKIT_URL_ENDPOINT must be a secure HTTPS URL without query parameters.', 503);
  }

  endpoint.pathname = endpoint.pathname.replace(/\/+$/, '');
  return endpoint.toString().replace(/\/+$/, '');
}

function getImageKitPrivateKey() {
  const privateKey = process.env.IMAGEKIT_PRIVATE_KEY?.trim();
  if (!privateKey) {
    throw new ImageKitError('ImageKit uploads are not configured. Set IMAGEKIT_PRIVATE_KEY in your server environment.', 503);
  }
  return privateKey;
}

export function isImageKitAssetUrl(value: string, endpoint = getImageKitUrlEndpoint()) {
  try {
    const imageUrl = new URL(value);
    const endpointUrl = new URL(endpoint);
    const endpointPath = endpointUrl.pathname.replace(/\/+$/, '');
    return imageUrl.protocol === 'https:'
      && imageUrl.origin === endpointUrl.origin
      && imageUrl.pathname.startsWith(`${endpointPath}/`);
  } catch {
    return false;
  }
}

export function isProjectImageKitAssetUrl(
  value: string,
  projectId: string,
  screenId: string,
  elementId: string,
  endpoint = getImageKitUrlEndpoint(),
) {
  if (!isImageKitAssetUrl(value, endpoint)) return false;
  const segments = new URL(value).pathname.split('/').filter(Boolean);
  const endpointSegmentCount = new URL(endpoint).pathname.split('/').filter(Boolean).length;
  const appforgeIndex = segments.indexOf('appforge', endpointSegmentCount);
  return appforgeIndex >= 0
    && segments[appforgeIndex + 1] === projectId
    && segments[appforgeIndex + 2] === screenId
    && segments[appforgeIndex + 3] === elementId;
}

export function signImageKitUrl(url: string, endpoint: string, privateKey = getImageKitPrivateKey()) {
  if (!isImageKitAssetUrl(url, endpoint)) {
    throw new ImageKitError('The image URL is outside the configured ImageKit endpoint.', 400);
  }

  const imageUrl = new URL(url);
  imageUrl.searchParams.delete('ik-s');
  imageUrl.searchParams.delete('ik-t');
  const endpointPath = new URL(endpoint).pathname.replace(/\/+$/, '');
  const relativeUrl = `${imageUrl.pathname.slice(endpointPath.length)}${imageUrl.search}`;
  const signature = createHmac('sha1', privateKey).update(relativeUrl).digest('hex');
  imageUrl.searchParams.set('ik-s', signature);
  return imageUrl.toString();
}

export function buildImageKitGenerationUrl(
  endpoint: string,
  prompt: string,
  outputPath: string,
  privateKey = getImageKitPrivateKey(),
) {
  const normalizedPrompt = prompt.trim();
  if (!normalizedPrompt || !/^appforge\/[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9-]+\.png$/i.test(outputPath)) {
    throw new ImageKitError('The image generation request is invalid.', 400);
  }

  const promptPath = encodeURIComponent(normalizedPrompt)
    .replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  const url = `${endpoint.replace(/\/+$/, '')}/ik-genimg-prompt-${promptPath}/${outputPath}`;
  return signImageKitUrl(url, endpoint, privateKey);
}

export function buildImageKitTransformationUrl(
  sourceUrl: string,
  operation: ImageKitTransformOperation,
  prompt: string,
  endpoint = getImageKitUrlEndpoint(),
  privateKey = getImageKitPrivateKey(),
) {
  if (!isImageKitAssetUrl(sourceUrl, endpoint)) {
    throw new ImageKitError('Select an image stored in this ImageKit account before transforming it.', 400);
  }

  const normalizedPrompt = prompt.trim();
  if (!normalizedPrompt) throw new ImageKitError('Describe the image change you want.', 400);

  const encodedPrompt = Buffer.from(normalizedPrompt, 'utf8').toString('base64');
  const operationName = operation === 'change-background' ? 'e-changebg' : 'e-edit';
  const transformation = `${operationName}-prompte-${encodedPrompt}`;
  const imageUrl = new URL(sourceUrl);
  const previousTransformations = imageUrl.searchParams.get('tr');
  imageUrl.searchParams.set(
    'tr',
    previousTransformations ? `${previousTransformations}:${transformation}` : transformation,
  );
  return signImageKitUrl(imageUrl.toString(), endpoint, privateKey);
}

export async function uploadImageKitAsset(file: File, fileName: string, folder: string, endpoint: string) {
  const privateKey = getImageKitPrivateKey();
  const body = new FormData();
  body.append('file', file, fileName);
  body.append('fileName', fileName);
  body.append('folder', folder);
  body.append('useUniqueFileName', 'true');

  let response: Response;
  try {
    response = await fetch(IMAGEKIT_UPLOAD_URL, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${privateKey}:`).toString('base64')}` },
      body,
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ImageKitError('ImageKit could not be reached. Check the server connection and try again.', 502);
  }

  if (!response.ok) {
    throw new ImageKitError('ImageKit rejected the upload. Check the ImageKit account configuration and try again.', 502);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ImageKitError('ImageKit returned an invalid upload response.', 502);
  }
  if (
    typeof payload !== 'object'
    || payload === null
    || !('url' in payload)
    || typeof payload.url !== 'string'
    || !isImageKitAssetUrl(payload.url, endpoint)
  ) {
    throw new ImageKitError('ImageKit returned an invalid image URL.', 502);
  }

  return signImageKitUrl(payload.url, endpoint, privateKey);
}

export async function waitForImageKitAsset(url: string) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Accept: 'image/*' },
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ImageKitError('ImageKit could not prepare the image. Please try again.', 502);
    }

    const isIntermediate = response.headers.get('is-intermediate-response')?.toLowerCase() === 'true';
    const isImage = response.ok && response.headers.get('content-type')?.toLowerCase().startsWith('image/');
    await response.body?.cancel();

    if (isImage) return;
    if (!isIntermediate) {
      throw new ImageKitError('ImageKit could not prepare this image. Check the prompt and try again.', 502);
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }

  throw new ImageKitError('ImageKit is still preparing this image. Please try again shortly.', 504);
}
