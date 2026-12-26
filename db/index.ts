import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '@/db/schema';

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
	throw new Error('DATABASE_URL is required to use the CloudHike database.');
}

declare global {
	// eslint-disable-next-line no-var
	var appForgePostgres: ReturnType<typeof postgres> | undefined;
}

const client = globalThis.appForgePostgres ?? postgres(databaseUrl, {
	prepare: false,
	max: 5,
	idle_timeout: 20,
	connect_timeout: 10,
});

if (process.env.NODE_ENV !== 'production') {
	globalThis.appForgePostgres = client;
}

export const db = drizzle({ client, schema });
export * from '@/db/schema';
