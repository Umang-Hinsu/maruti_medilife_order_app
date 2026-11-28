import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, numeric, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { companies } from './companies.js';
import { stockImports } from './stock-imports.js';

export const products = pgTable('products', {
  id: uuid().defaultRandom().primaryKey(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'restrict' }),
  name: text().notNull(),
  packing: text().notNull(),
  normalizedName: text('normalized_name').generatedAlwaysAs(
    sql`lower(btrim(regexp_replace("name", '[[:space:]]+', ' ', 'g')))`,
  ).notNull(),
  normalizedPacking: text('normalized_packing').generatedAlwaysAs(
    sql`lower(btrim(regexp_replace("packing", '[[:space:]]+', ' ', 'g')))`,
  ).notNull(),
  mrp: numeric({ precision: 12, scale: 2 }).notNull(),
  reportedClosing: integer('reported_closing').notNull(),
  stockQuantity: integer('stock_quantity').notNull(),
  imagePath: text('image_path'),
  active: boolean().default(true).notNull(),
  lastSeenImportId: uuid('last_seen_import_id').references(() => stockImports.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique('products_normalized_identity_unique').on(table.companyId, table.normalizedName, table.normalizedPacking),
  index('products_company_active_idx').on(table.companyId, table.active),
  index('products_last_seen_import_idx').on(table.lastSeenImportId),
  check('products_identity_not_blank', sql`${table.normalizedName} <> '' and ${table.normalizedPacking} <> ''`),
  check('products_mrp_valid', sql`${table.mrp} >= 0 and ${table.mrp} <> 'NaN'::numeric`),
  check('products_stock_nonnegative', sql`${table.reportedClosing} >= 0 and ${table.stockQuantity} >= 0`),
]);
