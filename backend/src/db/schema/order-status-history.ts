import { integer, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { orders } from './orders.js';
import { users } from './users.js';

export interface BillingReference {
  billedAt: string | null;
  billedBy: string | null;
  externalBillNumber: string | null;
  billingNotes: string | null;
}

export const orderStatusHistory = pgTable('order_status_history', {
  id: uuid().defaultRandom().primaryKey(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'restrict' }),
  previousStatus: text('previous_status').notNull(),
  newStatus: text('new_status').notNull(),
  changedBy: uuid('changed_by').notNull().references(() => users.id, { onDelete: 'restrict' }),
  changedAt: timestamp('changed_at', { withTimezone: true }).defaultNow().notNull(),
  reason: text(),
  billingReference: jsonb('billing_reference').$type<BillingReference>().notNull(),
  orderRevision: integer('order_revision').notNull(),
}, (table) => [
  unique('order_status_history_order_revision_unique').on(table.orderId, table.orderRevision),
]);
