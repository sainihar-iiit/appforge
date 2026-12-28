import { timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const MAX_BODY_BYTES = 6 * 1024 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_DEPENDENCIES = {
  '@react-native-async-storage/async-storage': '^2.2.0',
  'expo-secure-store': '~15.0.8',
  expo: '~54.0.0',
  react: '19.1.0',
  'react-native': '0.81.5',
};

export class RunnerError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function isProjectId(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function normalizeProjectFiles(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.files) || input.files.length < 2 || input.files.length > 200) {
    throw new RunnerError(400, 'The Expo project file list is invalid.');
  }

  let totalBytes = 0;
  const files = new Map();
  for (const file of input.files) {
    if (!file || typeof file !== 'object' || typeof file.path !== 'string' || typeof file.content !== 'string') {
      throw new RunnerError(400, 'An Expo project file is invalid.');
    }
    if (!isAllowedProjectPath(file.path) || files.has(file.path)) {
      throw new RunnerError(400, 'An Expo project file path is not allowed.');
    }
    const size = Buffer.byteLength(file.content, 'utf8');
    if (size > MAX_FILE_BYTES) throw new RunnerError(413, 'An Expo project file is too large.');
    totalBytes += size;
    if (totalBytes > MAX_TOTAL_FILE_BYTES) throw new RunnerError(413, 'The Expo project is too large.');
    files.set(file.path, file.content);
  }

  if (!files.has('App.tsx') || !files.has('app.json') || !files.has('package.json')) {
    throw new RunnerError(400, 'The Expo project is missing required files.');
  }
  validateAppManifest(files.get('app.json'));
  validatePackageManifest(files.get('package.json'));
  return files;
}

export function isAllowedProjectPath(value) {
  return /^(?:App\.tsx|app\.json|package\.json|theme\.ts|types\.ts|screens\/[a-z0-9-]+\.(?:tsx|ts)|data\/[a-zA-Z0-9._-]+\.(?:tsx|ts)|auth\/[a-zA-Z0-9._-]+\.tsx)$/.test(value);
}

function validateAppManifest(content) {
  let manifest;
  try {
    manifest = JSON.parse(content);
  } catch {
    throw new RunnerError(400, 'The Expo app manifest is invalid.');
  }
  if (!manifest || typeof manifest.expo?.name !== 'string' || typeof manifest.expo?.slug !== 'string') {
    throw new RunnerError(400, 'The Expo app manifest is incomplete.');
  }
}

function validatePackageManifest(content) {
  let manifest;
  try {
    manifest = JSON.parse(content);
  } catch {
    throw new RunnerError(400, 'The Expo package manifest is invalid.');
  }
  const dependencies = manifest?.dependencies;
  if (
    !manifest
    || manifest.private !== true
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.name ?? '')
    || !dependencies
    || typeof dependencies !== 'object'
    || Array.isArray(dependencies)
    || Object.keys(dependencies).some((name) => ALLOWED_DEPENDENCIES[name] !== dependencies[name])
    || !['expo', 'react', 'react-native'].every((name) => dependencies[name] === ALLOWED_DEPENDENCIES[name])
    || Object.keys(manifest).some((key) => !['name', 'version', 'private', 'main', 'scripts', 'dependencies'].includes(key))
    || manifest.main !== 'node_modules/expo/AppEntry.js'
    || manifest.version !== '1.0.0'
    || manifest.scripts?.start !== 'expo start'
    || manifest.scripts?.android !== 'expo start --android'
    || manifest.scripts?.ios !== 'expo start --ios'
    || Object.keys(manifest.scripts ?? {}).some((key) => !['start', 'android', 'ios'].includes(key))
  ) {
    throw new RunnerError(400, 'The Expo package manifest contains unsupported settings.');
  }
}

function isAuthorized(request, token) {
  const header = request.headers.authorization ?? '';
  const supplied = header.startsWith('Bearer ') ? Buffer.from(header.slice(7)) : Buffer.alloc(0);
  const expected = Buffer.from(token);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

async function readJsonBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) throw new RunnerError(413, 'The request body is too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RunnerError(400, 'The request body must be valid JSON.');
  }
}

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'application/json; charset=utf-8',
  });
  response.end(body);
}

async function choosePort() {
  const server = createNetServer();
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolvePromise);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Could not reserve a port for Metro.');
  }
  await new Promise((resolvePromise, reject) => server.close((error) => error ? reject(error) : resolvePromise()));
  return address.port;
}

function expoUrlFromOutput(value) {
  const clean = value.replace(ANSI_ESCAPE, '').replace(/\r/g, '');
  const match = clean.match(/\bexp:\/\/[^\s"'<>]+/);
  return match?.[0].replace(/[),.;]+$/, '') ?? null;
}

function readMessage(session) {
  return {
    status: session.status,
    url: session.status === 'ready' ? session.url : null,
    message: session.message,
  };
}

export function createPreviewRunner({
  token = process.env.APPFORGE_PREVIEW_TOKEN,
  root = process.env.APPFORGE_PREVIEW_ROOT ?? '/var/lib/appforge-preview',
  toolchain = process.env.EXPO_TOOLCHAIN_DIR ?? '/opt/expo',
  maxSessions = Number.parseInt(process.env.APPFORGE_PREVIEW_MAX_SESSIONS ?? '2', 10),
  idleTimeoutMs = Number.parseInt(process.env.APPFORGE_PREVIEW_IDLE_MINUTES ?? '30', 10) * 60 * 1000,
} = {}) {
  if (!token || token.length < 32) throw new Error('APPFORGE_PREVIEW_TOKEN must contain at least 32 characters.');
  if (!Number.isInteger(maxSessions) || maxSessions < 1 || maxSessions > 20) {
    throw new Error('APPFORGE_PREVIEW_MAX_SESSIONS must be between 1 and 20.');
  }
  if (!Number.isFinite(idleTimeoutMs) || idleTimeoutMs < 60_000) {
    throw new Error('APPFORGE_PREVIEW_IDLE_MINUTES must be at least 1.');
  }

  const stateRoot = resolve(root);
  const sessions = new Map();

  async function writeFiles(session, nextFiles) {
    for (const [relativePath, content] of nextFiles) {
      if (session.fileContents.get(relativePath) === content) continue;
      const destination = resolve(session.directory, relativePath);
      if (!destination.startsWith(`${session.directory}${sep}`)) {
        throw new RunnerError(400, 'An Expo project file path is invalid.');
      }
      await mkdir(dirname(destination), { recursive: true });
      const temporary = `${destination}.${process.pid}.tmp`;
      await writeFile(temporary, content, { encoding: 'utf8', mode: 0o600 });
      await rename(temporary, destination);
    }

    for (const oldPath of session.fileContents.keys()) {
      if (nextFiles.has(oldPath)) continue;
      const destination = resolve(session.directory, oldPath);
      await rm(destination, { force: true });
    }
    session.fileContents = nextFiles;
    session.lastActivityAt = Date.now();
  }

  async function stopSession(projectId) {
    const session = sessions.get(projectId);
    if (!session) return { status: 'idle', url: null, message: 'Expo preview is stopped.' };
    session.stopping = true;
    clearTimeout(session.startTimeout);
    if (session.child.exitCode === null && session.child.signalCode === null) {
      try {
        if (session.child.pid) process.kill(-session.child.pid, 'SIGTERM');
        else session.child.kill('SIGTERM');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
      await new Promise((resolvePromise) => {
        const timer = setTimeout(resolvePromise, 3000);
        session.child.once('close', () => {
          clearTimeout(timer);
          resolvePromise();
        });
      });
      if (session.child.pid && session.child.exitCode === null && session.child.signalCode === null) {
        try {
          process.kill(-session.child.pid, 'SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') throw error;
        }
      }
    }
    sessions.delete(projectId);
    await rm(session.directory, { recursive: true, force: true });
    return { status: 'idle', url: null, message: 'Expo preview is stopped.' };
  }

  async function startSession(projectId, files) {
    const existing = sessions.get(projectId);
    if (existing && existing.status !== 'error') {
      await writeFiles(existing, files);
      return readMessage(existing);
    }
    if (existing) await stopSession(projectId);
    if (sessions.size >= maxSessions) throw new RunnerError(503, 'All Expo preview slots are in use. Stop another preview or try again later.');

    const directory = resolve(stateRoot, projectId);
    if (!directory.startsWith(`${stateRoot}${sep}`)) throw new RunnerError(400, 'The project id is invalid.');
    await rm(directory, { recursive: true, force: true });
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await symlink(join(toolchain, 'node_modules'), join(directory, 'node_modules'), 'dir');
    const session = {
      child: null,
      directory,
      fileContents: new Map(),
      lastActivityAt: Date.now(),
      message: 'Starting the Expo Go tunnel.',
      output: '',
      startTimeout: undefined,
      status: 'starting',
      stopping: false,
      url: null,
    };
    try {
      await writeFiles(session, files);
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
    let child;
    try {
      const port = await choosePort();
      const cliPath = join(toolchain, 'node_modules', 'expo', 'bin', 'cli');
      child = spawn(process.execPath, [cliPath, 'start', '--tunnel', '--port', String(port), '--non-interactive', '--clear'], {
        cwd: directory,
        detached: true,
        env: {
          HOME: process.env.HOME ?? '/home/node',
          LANG: process.env.LANG ?? 'C.UTF-8',
          PATH: process.env.PATH ?? '',
          TMPDIR: process.env.TMPDIR ?? '/tmp',
          CI: '1',
          EXPO_NO_TELEMETRY: '1',
          NO_COLOR: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
    session.child = child;
    sessions.set(projectId, session);

    const consumeOutput = (chunk) => {
      session.output = `${session.output}${chunk.toString('utf8')}`.slice(-8000);
      const url = expoUrlFromOutput(session.output);
      if (url && session.status === 'starting') {
        session.status = 'ready';
        session.url = url;
        session.message = 'Expo Go preview is ready. Scan the code with Expo Go.';
        clearTimeout(session.startTimeout);
      }
    };
    child.stdout.on('data', consumeOutput);
    child.stderr.on('data', consumeOutput);
    child.once('error', (error) => {
      session.status = 'error';
      session.url = null;
      session.message = `Expo could not start: ${error.message}`;
      clearTimeout(session.startTimeout);
    });
    child.once('close', (code) => {
      clearTimeout(session.startTimeout);
      if (!session.stopping) {
        session.status = 'error';
        session.url = null;
        session.message = code === null
          ? 'The Expo preview process stopped unexpectedly.'
          : `The Expo preview process exited with code ${code}. Check the runner logs and retry.`;
      }
    });
    session.startTimeout = setTimeout(() => {
      if (session.status !== 'starting') return;
      session.status = 'error';
      session.message = 'The Expo tunnel did not become ready. Check the runner’s outbound network access and retry.';
      try {
        if (child.pid) process.kill(-child.pid, 'SIGTERM');
      } catch (error) {
        if (error.code !== 'ESRCH') session.message = 'The Expo tunnel timed out and could not be stopped cleanly.';
      }
    }, 120_000);
    return readMessage(session);
  }

  async function handle(request, response) {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname === '/health' && request.method === 'GET') {
      return sendJson(response, 200, { ok: true });
    }
    if (!isAuthorized(request, token)) return sendJson(response, 401, { error: 'Unauthorized.' });

    const match = url.pathname.match(/^\/projects\/([^/]+)(?:\/(start|files))?$/);
    if (!match || !isProjectId(match[1])) return sendJson(response, 404, { error: 'Not found.' });
    const projectId = match[1];
    const operation = match[2] ?? '';

    if (request.method === 'GET' && !operation) {
      const session = sessions.get(projectId);
      if (!session) return sendJson(response, 404, { error: 'Expo preview is not running.' });
      session.lastActivityAt = Date.now();
      return sendJson(response, 200, readMessage(session));
    }
    if (request.method === 'POST' && operation === 'start') {
      const files = normalizeProjectFiles(await readJsonBody(request));
      return sendJson(response, 200, await startSession(projectId, files));
    }
    if (request.method === 'PUT' && operation === 'files') {
      const session = sessions.get(projectId);
      if (!session || session.status === 'error') return sendJson(response, 404, { error: 'Expo preview is not running.' });
      const files = normalizeProjectFiles(await readJsonBody(request));
      await writeFiles(session, files);
      return sendJson(response, 200, readMessage(session));
    }
    if (request.method === 'DELETE' && !operation) {
      return sendJson(response, 200, await stopSession(projectId));
    }
    return sendJson(response, 405, { error: 'Method not allowed.' });
  }

  const server = createHttpServer((request, response) => {
    void handle(request, response).catch((error) => {
      const status = Number.isInteger(error?.status) ? error.status : 500;
      if (status === 500) console.error('[expo-preview-runner] Request failed', error);
      if (!response.headersSent) sendJson(response, status, { error: status === 500 ? 'The Expo preview runner failed.' : error.message });
      else response.destroy();
    });
  });

  const idleSweep = setInterval(() => {
    const now = Date.now();
    for (const [projectId, session] of sessions) {
      if (!session.stopping && now - session.lastActivityAt > idleTimeoutMs) {
        void stopSession(projectId).catch((error) => console.error('[expo-preview-runner] Could not stop an idle preview', error));
      }
    }
  }, 60_000);
  idleSweep.unref();

  return {
    server,
    close: async () => {
      clearInterval(idleSweep);
      for (const projectId of sessions.keys()) await stopSession(projectId);
      await new Promise((resolvePromise, reject) => server.close((error) => error ? reject(error) : resolvePromise()));
    },
    listen: (port = Number.parseInt(process.env.PORT ?? '3001', 10), host = '0.0.0.0') => (
      new Promise((resolvePromise, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolvePromise(server.address()));
      })
    ),
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const runner = createPreviewRunner();
  const address = await runner.listen();
  console.log(`[expo-preview-runner] Listening on ${typeof address === 'object' && address ? address.port : 'unknown'}`);
  const shutdown = async () => {
    await runner.close();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
