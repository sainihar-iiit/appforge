import { z } from 'zod';
import type { AppDataModel, AppDataTable, AppDataFieldType } from '@/lib/project-agent-types';

export const dataModelIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);

export const appDataModelSchema = z.object({
  tables: z.array(z.object({
    id: dataModelIdSchema,
    name: z.string().min(1).max(50),
    description: z.string().min(1).max(180),
    fields: z.array(z.object({
      name: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/),
      type: z.enum(['text', 'integer', 'decimal', 'boolean', 'date', 'timestamp']),
      required: z.boolean(),
      uniqueWithinUser: z.boolean(),
      referencesTableId: dataModelIdSchema.nullable(),
    })).min(1).max(20),
  })).min(1).max(12),
});

const fieldSqlTypes: Record<AppDataFieldType, string> = {
  text: 'TEXT',
  integer: 'INTEGER',
  decimal: 'NUMERIC',
  boolean: 'BOOLEAN',
  date: 'DATE',
  timestamp: 'TIMESTAMPTZ',
};

export function validateAppDataModel(dataModel: AppDataModel) {
  const tableIds = new Set<string>();
  for (const table of dataModel.tables) {
    if (tableIds.has(table.id)) return false;
    tableIds.add(table.id);
    const fieldNames = new Set<string>();
    for (const field of table.fields) {
      if (
        fieldNames.has(field.name)
        || ['id', 'owner_id', 'created_at', 'updated_at'].includes(field.name)
        || (field.referencesTableId && (field.referencesTableId === table.id || field.type !== 'text'))
      ) return false;
      fieldNames.add(field.name);
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const tables = new Map(dataModel.tables.map((table) => [table.id, table]));
  const visit = (tableId: string): boolean => {
    if (visiting.has(tableId)) return false;
    if (visited.has(tableId)) return true;
    const table = tables.get(tableId);
    if (!table) return false;
    visiting.add(tableId);
    for (const field of table.fields) {
      if (field.referencesTableId && !visit(field.referencesTableId)) return false;
    }
    visiting.delete(tableId);
    visited.add(tableId);
    return true;
  };
  return dataModel.tables.every((table) => visit(table.id));
}

export function getOrderedAppDataTables(dataModel: AppDataModel) {
  if (!validateAppDataModel(dataModel)) throw new Error('The app data model is invalid.');
  const tables = new Map(dataModel.tables.map((table) => [table.id, table]));
  const visited = new Set<string>();
  const ordered: AppDataTable[] = [];

  const visit = (table: AppDataTable) => {
    if (visited.has(table.id)) return;
    for (const field of table.fields) {
      if (field.referencesTableId) {
        const parent = tables.get(field.referencesTableId);
        if (!parent) throw new Error(`The ${table.name} table references a missing table.`);
        visit(parent);
      }
    }
    visited.add(table.id);
    ordered.push(table);
  };

  dataModel.tables.forEach(visit);
  return ordered;
}

export function appDataTableName(projectId: string, tableId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(projectId) || !/^[a-z][a-z0-9_]{0,31}$/.test(tableId)) {
    throw new Error('The app data table identifier is invalid.');
  }
  return `af_${projectId.replace(/-/g, '').slice(0, 12)}_${tableId}`;
}

export function quoteAppDataIdentifier(identifier: string) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(identifier)) {
    throw new Error('The app data database identifier is invalid.');
  }
  return `"${identifier}"`;
}

export function buildAppDataTableStatements(projectId: string, dataModel: AppDataModel) {
  const orderedTables = getOrderedAppDataTables(dataModel);
  const tableNames = new Map(orderedTables.map((table) => [table.id, appDataTableName(projectId, table.id)]));
  const statements: string[] = [];

  for (const table of orderedTables) {
    const tableName = quoteAppDataIdentifier(tableNames.get(table.id)!);
    const columns = [
      '"id" TEXT NOT NULL',
      '"owner_id" TEXT NOT NULL',
      '"created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()',
      '"updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()',
      ...table.fields.map((field) => (
        `${quoteAppDataIdentifier(field.name)} ${fieldSqlTypes[field.type]}${field.required ? ' NOT NULL' : ''}`
      )),
    ];
    const constraints = [
      'PRIMARY KEY ("id")',
      'UNIQUE ("owner_id", "id")',
      ...table.fields
        .filter((field) => field.uniqueWithinUser)
        .map((field) => `UNIQUE ("owner_id", ${quoteAppDataIdentifier(field.name)})`),
      ...table.fields.flatMap((field) => {
        if (!field.referencesTableId) return [];
        const parentName = quoteAppDataIdentifier(tableNames.get(field.referencesTableId)!);
        return [`FOREIGN KEY ("owner_id", ${quoteAppDataIdentifier(field.name)}) REFERENCES ${parentName} ("owner_id", "id") ON DELETE CASCADE`];
      }),
    ];
    statements.push(`CREATE TABLE IF NOT EXISTS ${tableName} (${[...columns, ...constraints].join(', ')})`);

    for (const field of table.fields) {
      statements.push(
        `ALTER TABLE ${tableName} ADD COLUMN IF NOT EXISTS ${quoteAppDataIdentifier(field.name)} ${fieldSqlTypes[field.type]}`,
      );
    }
    const projectPrefix = projectId.replace(/-/g, '').slice(0, 10);
    const ownerIndex = quoteAppDataIdentifier(`idx_af_${projectPrefix}_${table.id.slice(0, 24)}_owner_created`);
    statements.push(`CREATE INDEX IF NOT EXISTS ${ownerIndex} ON ${tableName} ("owner_id", "created_at" DESC)`);
  }

  return statements;
}
