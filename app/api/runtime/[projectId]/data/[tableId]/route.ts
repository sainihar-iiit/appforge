import { NextRequest, NextResponse } from 'next/server';
import type { AppDataField, AppDataFieldType, AppDataTable } from '@/lib/project-agent-types';
import {
  appDataTableName,
  quoteAppDataIdentifier,
} from '@/lib/app-data-model';
import {
  createGeneratedAppDatabase,
  GeneratedAppAuthorizationError,
  GeneratedAppRuntimeError,
  resolveGeneratedAppRuntime,
} from '@/lib/cloudhike-app-runtime';

export const runtime = 'nodejs';
export const maxDuration = 30;

type RouteParams = { params: Promise<{ projectId: string; tableId: string }> };
type AppRecord = Record<string, unknown>;
type AppDataSqlValue = string | number | boolean | null;

export async function GET(request: NextRequest, { params }: RouteParams) {
  const authorized = await authorize(request, params);
  if (authorized instanceof NextResponse) return authorized;
  const id = request.nextUrl.searchParams.get('id');
  if (id !== null && !isValidRecordId(id)) {
    return NextResponse.json({ error: 'The record id is invalid.' }, { status: 400 });
  }

  const database = createGeneratedAppDatabase(authorized.runtime.databaseUrl);
  try {
    const { table, tableName } = authorized;
    const columns = ['id', 'created_at', 'updated_at', ...table.fields.map((field) => field.name)]
      .map(quoteAppDataIdentifier).join(', ');
    const from = quoteAppDataIdentifier(tableName);
    if (id !== null) {
      const rows = await database.unsafe(
        `SELECT ${columns} FROM ${from} WHERE "owner_id" = $1 AND "id" = $2 LIMIT 1`,
        [authorized.runtime.userId, id],
      );
      return NextResponse.json({ record: rows[0] ? toAppRecord(rows[0] as AppRecord, table) : null });
    }

    const rows = await database.unsafe(
      `SELECT ${columns} FROM ${from} WHERE "owner_id" = $1 ORDER BY "created_at" DESC LIMIT 500`,
      [authorized.runtime.userId],
    );
    return NextResponse.json({ records: rows.map((row) => toAppRecord(row as AppRecord, table)) });
  } catch {
    return NextResponse.json({ error: 'App data could not be loaded right now.' }, { status: 503 });
  } finally {
    await database.end({ timeout: 5 });
  }
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  const authorized = await authorize(request, params);
  if (authorized instanceof NextResponse) return authorized;
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > 128 * 1024) {
    return NextResponse.json({ error: 'App data records must be 128 KB or smaller.' }, { status: 413 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Send a valid app data record.' }, { status: 400 });
  }
  const input = body as { id?: unknown; value?: unknown } | null;
  if (typeof input?.id !== 'string' || !isValidRecordId(input.id) || !isRecord(input.value)) {
    return NextResponse.json({ error: 'Provide a valid record id and an object of table fields.' }, { status: 400 });
  }

  let values: AppDataSqlValue[];
  try {
    values = prepareFieldValues(input.value, authorized.table);
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'The record does not match its table schema.',
    }, { status: 400 });
  }

  const database = createGeneratedAppDatabase(authorized.runtime.databaseUrl);
  try {
    const { table, tableName } = authorized;
    const tableSql = quoteAppDataIdentifier(tableName);
    const fields = table.fields.map((field) => field.name);
    const columns = ['id', 'owner_id', ...fields, 'updated_at'];
    const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ');
    const updates = [
      ...fields.map((field) => `${quoteAppDataIdentifier(field)} = EXCLUDED.${quoteAppDataIdentifier(field)}`),
      '"updated_at" = NOW()',
    ].join(', ');
    const returnedColumns = ['id', 'created_at', 'updated_at', ...fields]
      .map(quoteAppDataIdentifier).join(', ');
    const rows = await database.unsafe(
      `INSERT INTO ${tableSql} AS current_row (${columns.map(quoteAppDataIdentifier).join(', ')}) VALUES (${placeholders}) ON CONFLICT ("id") DO UPDATE SET ${updates} WHERE current_row."owner_id" = EXCLUDED."owner_id" RETURNING ${returnedColumns}`,
      [input.id, authorized.runtime.userId, ...values, new Date()],
    );
    if (!rows.length) return NextResponse.json({ error: 'This record id is already used by another account.' }, { status: 409 });
    return NextResponse.json({ record: toAppRecord(rows[0] as AppRecord, table) });
  } catch (error) {
    if (getPostgresErrorCode(error) === '23505') {
      return NextResponse.json({ error: 'A record with this unique value already exists.' }, { status: 409 });
    }
    if (getPostgresErrorCode(error) === '23503') {
      return NextResponse.json({ error: 'A related record could not be found for this user.' }, { status: 400 });
    }
    return NextResponse.json({ error: 'App data could not be saved right now.' }, { status: 503 });
  } finally {
    await database.end({ timeout: 5 });
  }
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const authorized = await authorize(request, params);
  if (authorized instanceof NextResponse) return authorized;
  const id = request.nextUrl.searchParams.get('id');
  if (id === null || !isValidRecordId(id)) {
    return NextResponse.json({ error: 'Provide a valid record id.' }, { status: 400 });
  }

  const database = createGeneratedAppDatabase(authorized.runtime.databaseUrl);
  try {
    const rows = await database.unsafe(
      `DELETE FROM ${quoteAppDataIdentifier(authorized.tableName)} WHERE "owner_id" = $1 AND "id" = $2 RETURNING "id"`,
      [authorized.runtime.userId, id],
    );
    return NextResponse.json({ deleted: rows.length > 0 });
  } catch {
    return NextResponse.json({ error: 'App data could not be deleted right now.' }, { status: 503 });
  } finally {
    await database.end({ timeout: 5 });
  }
}

async function authorize(request: NextRequest, params: RouteParams['params']) {
  const { projectId, tableId } = await params;
  const authorization = request.headers.get('authorization') ?? '';
  const match = authorization.match(/^Bearer ([^\s]+)$/);
  if (!match) return NextResponse.json({ error: 'Sign in to access this app data.' }, { status: 401 });

  try {
    const runtimeConfig = await resolveGeneratedAppRuntime(projectId, match[1]);
    const table = runtimeConfig.dataModel.tables.find((item) => item.id === tableId);
    if (!table) return NextResponse.json({ error: 'This app data table does not exist.' }, { status: 404 });
    return { runtime: runtimeConfig, table, tableName: appDataTableName(projectId, tableId) };
  } catch (error) {
    if (error instanceof GeneratedAppAuthorizationError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    if (error instanceof GeneratedAppRuntimeError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    return NextResponse.json({ error: 'App data service is temporarily unavailable.' }, { status: 503 });
  }
}

function isRecord(value: unknown): value is AppRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidRecordId(value: string) {
  return value.length > 0 && value.length <= 200 && !value.includes('\u0000');
}

function prepareFieldValues(input: AppRecord, table: AppDataTable): AppDataSqlValue[] {
  const fieldsByName = new Map(table.fields.map((field) => [field.name, field]));
  const valuesByName = new Map<string, AppDataSqlValue>();
  for (const [key, value] of Object.entries(input)) {
    const fieldName = toSnakeCase(key);
    const field = fieldsByName.get(fieldName);
    if (!field) throw new Error(`"${key}" is not a field in the ${table.name} table.`);
    if (valuesByName.has(fieldName)) throw new Error(`The "${key}" field was provided more than once.`);
    valuesByName.set(fieldName, validateFieldValue(field, value));
  }
  for (const field of table.fields) {
    if (field.required && (!valuesByName.has(field.name) || valuesByName.get(field.name) === null)) {
      throw new Error(`The "${toCamelCase(field.name)}" field is required.`);
    }
  }
  return table.fields.map((field) => valuesByName.get(field.name) ?? null);
}

function validateFieldValue(field: AppDataField, value: unknown): AppDataSqlValue {
  if (value === null && !field.required) return null;
  if (value === null) throw new Error(`The "${toCamelCase(field.name)}" field is required.`);
  switch (field.type) {
    case 'text':
      if (typeof value === 'string' && value.length <= 20000) return value;
      break;
    case 'integer':
      if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
      break;
    case 'decimal':
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      break;
    case 'boolean':
      if (typeof value === 'boolean') return value;
      break;
    case 'date':
    case 'timestamp':
      if (typeof value === 'string' && isValidDate(value)) return value;
      break;
  }
  throw new Error(`The "${toCamelCase(field.name)}" field must be a valid ${field.type} value.`);
}

function isValidDate(value: string) {
  return value.length <= 64 && Number.isFinite(Date.parse(value));
}

function toAppRecord(row: AppRecord, table: AppDataTable) {
  const value = Object.fromEntries(table.fields.map((field) => [
    toCamelCase(field.name),
    normalizeDatabaseValue(field.type, row[field.name]),
  ]));
  return {
    id: String(row.id),
    value,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeDatabaseValue(type: AppDataFieldType, value: unknown) {
  if (value === null || value === undefined) return null;
  if (type === 'decimal') {
    const number = Number(value);
    return Number.isFinite(number) ? number : value;
  }
  return value;
}

function toSnakeCase(value: string) {
  return value.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function toCamelCase(value: string) {
  return value.replace(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());
}

function getPostgresErrorCode(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : null;
}
