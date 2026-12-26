import 'server-only';

import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';

let storageClient: S3Client | undefined;

function getStorageConfig() {
  const { S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
  if (!S3_ENDPOINT || !S3_REGION || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
    throw new Error('CloudHike Storage is not fully configured.');
  }
  const endpoint = new URL(S3_ENDPOINT);
  if (endpoint.protocol !== 'https:' && !['localhost', '127.0.0.1', '::1'].includes(endpoint.hostname)) {
    throw new Error('CloudHike Storage must use HTTPS.');
  }
  return { endpoint: endpoint.toString(), region: S3_REGION, bucket: S3_BUCKET, accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY };
}

function getStorageClient() {
  if (!storageClient) {
    const config = getStorageConfig();
    storageClient = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  }
  return storageClient;
}

export type ProjectUpload = { key: string; name: string; contentType: string; size: number; file: File };

export function createProjectObjectKey(userId: string, projectId: string, assetId: string, fileName: string) {
  const safeName = fileName.normalize('NFKD').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100) || 'asset';
  return `users/${encodeURIComponent(userId)}/projects/${projectId}/${assetId}-${safeName}`;
}

export async function uploadProjectAsset(bucket: string, key: string, file: File, contentType: string) {
  const bytes = Buffer.from(await file.arrayBuffer());
  await getStorageClient().send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: bytes,
    ContentLength: bytes.byteLength,
    ContentType: contentType,
    Metadata: { originalname: encodeURIComponent(file.name.slice(0, 180)) },
  }));
}

export async function deleteProjectAsset(bucket: string, key: string) {
  await getStorageClient().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}

export async function createProjectAssetUrl(bucket: string, key: string) {
  return getSignedUrl(getStorageClient(), new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 15 * 60 });
}

export function getProjectStorageBucket() {
  return getStorageConfig().bucket;
}
