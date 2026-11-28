import { sql } from 'drizzle-orm';
import { bigint, check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const stockImports = pgTable('stock_imports', {
  id: uuid().defaultRandom().primaryKey(),
  actorId: uuid('actor_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  fileName: text('file_name').notNull(),
  sha256: text().notNull(),
  status: text().notNull(),
  baseRevision: bigint('base_revision', { mode: 'bigint' }).notNull(),
  appliedRevision: bigint('applied_revision', { mode: 'bigint' }),
  reportPeriodText: text('report_period_text'),
  counts: jsonb(),
  errors: jsonb(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  ownerReconciledAt: timestamp('owner_reconciled_at', { withTimezone: true }),
  idempotencyKey: text('idempotency_key').notNull().unique(),
}, (table) => [
  index('stock_imports_actor_created_idx').on(table.actorId, table.createdAt),
  index('stock_imports_created_idx').on(table.createdAt),
  uniqueIndex('stock_imports_changed_revision_unique').on(table.appliedRevision)
    .where(sql`${table.appliedRevision} > ${table.baseRevision}`),
  check('stock_imports_sha256_format', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
  check('stock_imports_required_text', sql`btrim(${table.fileName}) <> '' and btrim(${table.status}) <> '' and btrim(${table.idempotencyKey}) <> ''`),
  check('stock_imports_revision_valid', sql`${table.baseRevision} >= 0 and (${table.appliedRevision} is null or ${table.appliedRevision} >= ${table.baseRevision})`),
  check('stock_imports_application_metadata', sql`(${table.appliedRevision} is null and ${table.appliedAt} is null) or
    (${table.appliedRevision} is not null and ${table.appliedAt} is not null and
      ${table.ownerReconciledAt} is not null and ${table.ownerReconciledAt} <= ${table.appliedAt})`),
]);
