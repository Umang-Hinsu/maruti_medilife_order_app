import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

const singletonId = '00000000-0000-0000-0000-000000000001';

export const customerState = pgTable('customer_state', {
  id: uuid().default(singletonId).primaryKey(),
  revision: bigint({ mode: 'bigint' }).default(sql`0`).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check('customer_state_singleton_id', sql`${table.id} = '${sql.raw(singletonId)}'::uuid`),
  check('customer_state_nonnegative_revision', sql`${table.revision} >= 0`),
]);
