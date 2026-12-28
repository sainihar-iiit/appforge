import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import {
  buildImageKitGenerationUrl,
  buildImageKitTransformationUrl,
  isProjectImageKitAssetUrl,
} from './imagekit.ts';
import { applyExpoPreviewOverrides } from './expo-preview-source.ts';

const endpoint = 'https://ik.imagekit.io/appforge-test';
const projectId = '123e4567-e89b-12d3-a456-426614174000';
const imagePath = `appforge/${projectId}/home/hero-image/original.png`;

test('generation URLs encode prompts and use a unique project image path', () => {
  const url = new URL(buildImageKitGenerationUrl(
    endpoint,
    'A snowy road / at dusk?',
    `${imagePath.slice(0, -'original.png'.length)}generated.png`,
    'test-private-key',
  ));

  assert.match(url.pathname, /ik-genimg-prompt-A%20snowy%20road%20%2F%20at%20dusk%3F/);
  assert.match(url.pathname, new RegExp(`/appforge/${projectId}/home/hero-image/generated\\.png$`));
  assert.ok(url.searchParams.get('ik-s'));
});

test('AI transforms are URL-encoded and chained with existing transformations', () => {
  const sourceUrl = `${endpoint}/${imagePath}?tr=w-600`;
  const transformedUrl = new URL(buildImageKitTransformationUrl(
    sourceUrl,
    'edit',
    'add a blue sky / clouds',
    endpoint,
    'test-private-key',
  ));
  const promptToken = Buffer.from('add a blue sky / clouds').toString('base64');

  assert.equal(transformedUrl.searchParams.get('tr'), `w-600:e-edit-prompte-${promptToken}`);
  assert.match(transformedUrl.search, /%3D/);
  assert.equal(isProjectImageKitAssetUrl(transformedUrl.toString(), projectId, 'home', 'hero-image', endpoint), true);
  assert.equal(isProjectImageKitAssetUrl(transformedUrl.toString(), projectId, 'home', 'other-image', endpoint), false);
  assert.equal(
    isProjectImageKitAssetUrl(
      `https://ik.imagekit.io/appforge/appforge/${projectId}/home/hero-image/original.png`,
      projectId,
      'home',
      'hero-image',
      'https://ik.imagekit.io/appforge',
    ),
    true,
  );
  const signature = transformedUrl.searchParams.get('ik-s');
  const unsignedUrl = new URL(transformedUrl);
  unsignedUrl.searchParams.delete('ik-s');
  unsignedUrl.searchParams.delete('ik-t');
  const relativeUrl = `${unsignedUrl.pathname.slice(new URL(endpoint).pathname.length)}${unsignedUrl.search}`;
  assert.equal(
    signature,
    createHmac('sha1', 'test-private-key').update(relativeUrl).digest('hex'),
  );
});

test('saved image overrides replace the generated React Native Image source', () => {
  const source = [
    "import { Image } from 'react-native';",
    'export default function Home() {',
    `  return <Image testID="home.hero-image" source={require('../assets/hero.png')} />;`,
    '}',
  ].join('\n');
  const imageUrl = `${endpoint}/appforge/${projectId}/home/hero-image/generated.png`;
  const updated = applyExpoPreviewOverrides(source, 'home', {
    'hero-image': { imageUrl },
  });

  assert.ok(updated.includes(`source={{ uri: "${imageUrl}" }}`));
  assert.ok(!updated.includes('require('));
  assert.equal(
    applyExpoPreviewOverrides(updated, 'home', { 'hero-image': { imageUrl } }),
    updated,
  );
});
