import 'server-only';

import type { CallToolResult } from '@openai/agents';
import { buildAppDataTableStatements } from '@/lib/app-data-model';
import { createGeneratedAppDatabase } from '@/lib/cloudhike-app-runtime';
import type { AppDataModel } from '@/lib/project-agent-types';

const REQUIRED_ENVIRONMENT_KEYS = ['DATABASE_URL', 'AUTH_URL', 'AUTH_PUBLISHABLE_KEY'] as const;
type RequiredEnvironmentKey = typeof REQUIRED_ENVIRONMENT_KEYS[number];
type CloudHikeAppEnvironment = Record<RequiredEnvironmentKey, string>;

export function readCloudHikeAppEnvironment(result: CallToolResult): CloudHikeAppEnvironment {
  const values = new Map<RequiredEnvironmentKey, string>();
  const readObject = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach(readObject);
      return;
    }
    for (const [key, item] of Object.entries(value)) {
      if (isRequiredEnvironmentKey(key) && typeof item === 'string') {
        values.set(key, item.trim());
      } else if (typeof item === 'string' && (key.toLowerCase().includes('env') || item.includes('DATABASE_URL='))) {
        readDotenv(item, values);
      } else {
        readObject(item);
      }
    }
  };

  readObject(result.structuredContent);
  for (const item of result.content) {
    if (item.type !== 'text' || typeof item.text !== 'string') continue;
    try {
      readObject(JSON.parse(item.text) as unknown);
    } catch {
      readDotenv(item.text, values);
    }
  }

  const missing = REQUIRED_ENVIRONMENT_KEYS.filter((key) => !values.get(key));
  if (missing.length) {
    throw new Error(`CloudHike environment is missing required values: ${missing.join(', ')}.`);
  }
  const environment = Object.fromEntries(REQUIRED_ENVIRONMENT_KEYS.map((key) => [key, values.get(key)!])) as CloudHikeAppEnvironment;
  validatePublicAuthConfiguration(environment.AUTH_URL, environment.AUTH_PUBLISHABLE_KEY);
  return environment;
}

export async function createCloudHikeAppTables(databaseUrl: string, projectId: string, model: AppDataModel) {
  const database = createGeneratedAppDatabase(databaseUrl);
  try {
    const statements = buildAppDataTableStatements(projectId, model);
    await database.begin(async (transaction) => {
      for (const statement of statements) await transaction.unsafe(statement);
    });
  } finally {
    await database.end({ timeout: 5 });
  }
}

function readDotenv(source: string, target: Map<RequiredEnvironmentKey, string>) {
  for (const line of source.replace(/```(?:env)?/g, '').split(/\r?\n/)) {
    const match = line.trim().match(/^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (!match || !isRequiredEnvironmentKey(match[1])) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (value) target.set(match[1], value);
  }
}

function isRequiredEnvironmentKey(value: string): value is RequiredEnvironmentKey {
  return REQUIRED_ENVIRONMENT_KEYS.some((key) => key === value);
}

function validatePublicAuthConfiguration(authUrl: string, publishableKey: string) {
  let url: URL;
  try {
    url = new URL(authUrl);
  } catch {
    throw new Error('CloudHike returned an invalid AUTH_URL.');
  }
  if (url.protocol !== 'https:' || (url.hostname !== 'cloudhike.dev' && !url.hostname.endsWith('.cloudhike.dev'))) {
    throw new Error('CloudHike returned an unsafe AUTH_URL.');
  }
  if (publishableKey.length < 8 || publishableKey.length > 512 || /\s/.test(publishableKey)) {
    throw new Error('CloudHike returned an invalid AUTH_PUBLISHABLE_KEY.');
  }
}
