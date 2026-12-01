import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, numeric, pgSequence, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { customers } from './customers.js';
import { users } from './users.js';

export const orderNumberSequence = pgSequence('order_number_seq');

export const orders = pgTable('orders', {
  id: uuid().defaultRandom().primaryKey(),
  orderNumber: text('order_number').notNull().unique()
    .default(sql`('ORD-' || to_char(nextval('public.order_number_seq'::regclass), 'FM9999999999999000000'))`),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'restrict' }),
  createdBy: uuid('created_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
  status: text().notNull(),
  customerSnapshot: jsonb('customer_snapshot').$type<{
    name: string; contactPerson: string | null; mobile: string | null; address: string | null;
    city: string | null; gstin: string | null;
  }>(),
  totalQuantity: bigint('total_quantity', { mode: 'bigint' }).default(sql`0`).notNull(),
  totalAmount: numeric('total_amount', { precision: 30, scale: 2 }).default('0').notNull(),
  notes: text(),
  revision: integer().default(1).notNull(),
  stockImportGeneration: bigint('stock_import_generation', { mode: 'bigint' }),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancellationReason: text('cancellation_reason'),
  billingReconciliationRequired: boolean('billing_reconciliation_required').default(false).notNull(),
  billedAt: timestamp('billed_at', { withTimezone: true }),
  billedBy: uuid('billed_by').references(() => users.id, { onDelete: 'restrict' }),
  externalBillNumber: text('external_bill_number'),
  billingNotes: text('billing_notes'),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('orders_customer_idx').on(table.customerId),
  index('orders_status_created_idx').on(table.status, table.createdAt),
  index('orders_creator_created_idx').on(table.createdBy, table.createdAt),
  index('orders_created_id_idx').on(table.createdAt, table.id),
  index('orders_billed_at_idx').on(table.billedAt),
  index('orders_external_bill_number_idx').on(sql`lower(${table.externalBillNumber})`),
  index('orders_billing_reconciliation_idx').on(table.createdAt, table.id)
    .where(sql`${table.billingReconciliationRequired} = true`),
  check('orders_totals_revision_valid', sql`${table.totalQuantity} >= 0 and ${table.totalAmount} >= 0
    and ${table.totalAmount} <> 'NaN'::numeric and ${table.revision} > 0`),
  check('orders_required_text', sql`btrim(${table.status}) <> '' and btrim(${table.idempotencyKey}) <> ''`),
  check('orders_status_valid', sql`${table.status} in ('PENDING_BILLING', 'BILLED', 'CANCELLED')`),
]);
