import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const companies = pgTable('companies', {
  id: uuid().defaultRandom().primaryKey(),
  name: text().notNull(),
  normalizedName: text('normalized_name').generatedAlwaysAs(
    sql`lower(btrim(regexp_replace("name", '[[:space:]]+', ' ', 'g')))`,
  ).notNull().unique(),
  active: boolean().default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check('companies_name_not_blank', sql`${table.normalizedName} <> ''`),
]);
