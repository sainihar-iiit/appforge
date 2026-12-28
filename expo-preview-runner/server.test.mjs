import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreviewRunner, isAllowedProjectPath, isProjectId, normalizeProjectFiles, RunnerError } from './server.mjs';

const validFiles = [
  { path: 'App.tsx', content: 'export default function App() { return null; }' },
  { path: 'app.json', content: JSON.stringify({ expo: { name: 'Test App', slug: 'test-app' } }) },
  {
    path: 'package.json',
    content: JSON.stringify({
      name: 'test-app',
      version: '1.0.0',
      private: true,
      main: 'node_modules/expo/AppEntry.js',
      scripts: { start: 'expo start', android: 'expo start --android', ios: 'expo start --ios' },
      dependencies: { expo: '~54.0.0', react: '19.1.0', 'react-native': '0.81.5' },
    }),
  },
];

test('accepts the generated Expo file set and rejects unsafe paths', () => {
  assert.equal(normalizeProjectFiles({ files: validFiles }).size, 3);
  assert.equal(isAllowedProjectPath('screens/home.tsx'), true);
  assert.equal(isAllowedProjectPath('../package.json'), false);
  assert.equal(isAllowedProjectPath('package-lock.json'), false);
});

test('rejects extra package dependencies and install scripts', () => {
  const unsafe = structuredClone(validFiles);
  const packageFile = JSON.parse(unsafe[2].content);
  packageFile.scripts.postinstall = 'node arbitrary.js';
  unsafe[2].content = JSON.stringify(packageFile);
  assert.throws(
    () => normalizeProjectFiles({ files: unsafe }),
    (error) => error instanceof RunnerError && error.status === 400,
  );
});

test('accepts UUID project ids and rejects path-like ids', () => {
  assert.equal(isProjectId('123e4567-e89b-42d3-a456-426614174000'), true);
  assert.equal(isProjectId('../123e4567-e89b-42d3-a456-426614174000'), false);
});

test('exposes a minimal health endpoint and protects project status', async () => {
  const runner = createPreviewRunner({ token: 'x'.repeat(32), root: './test-preview-data' });
  const address = await runner.listen(0, '127.0.0.1');
  assert.ok(address && typeof address === 'object');
  try {
    const origin = `http://127.0.0.1:${address.port}`;
    const health = await fetch(`${origin}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });

    const status = await fetch(`${origin}/projects/123e4567-e89b-42d3-a456-426614174000`);
    assert.equal(status.status, 401);
  } finally {
    await runner.close();
  }
});
