import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const customers = pgTable('customers', {
  id: uuid().defaultRandom().primaryKey(),
  name: text().notNull(),
  address: text(),
  active: boolean().default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check('customers_name_not_blank', sql`btrim(${table.name}) <> ''`),
  index('customers_name_id_idx').on(sql`lower(${table.name})`, table.id),
  index('customers_active_name_id_idx').on(table.active, sql`lower(${table.name})`, table.id),
]);
