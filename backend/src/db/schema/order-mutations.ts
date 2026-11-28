import { integer, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { orders } from './orders.js';
import { users } from './users.js';

export const orderMutations = pgTable('order_mutations', {
  requestId: uuid('request_id').primaryKey(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'restrict' }),
  actorId: uuid('actor_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  revision: integer().notNull(),
  kind: text().notNull(),
  payloadHash: text('payload_hash').notNull(),
  result: jsonb().notNull(),
  audit: jsonb(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique('order_mutations_order_revision_unique').on(table.orderId, table.revision),
]);
