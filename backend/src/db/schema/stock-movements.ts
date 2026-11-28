import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { orderItems } from './order-items.js';
import { products } from './products.js';
import { stockImports } from './stock-imports.js';
import { users } from './users.js';

export const stockMovements = pgTable('stock_movements', {
  id: uuid().defaultRandom().primaryKey(),
  productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
  orderItemId: uuid('order_item_id'),
  importId: uuid('import_id').references(() => stockImports.id, { onDelete: 'restrict' }),
  actorId: uuid('actor_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  quantityDelta: integer('quantity_delta').notNull(),
  movementType: text('movement_type').notNull(),
  operationKey: text('operation_key').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    name: 'stock_movements_order_item_product_fk',
    columns: [table.orderItemId, table.productId],
    foreignColumns: [orderItems.id, orderItems.productId],
  }).onDelete('restrict'),
  index('stock_movements_product_created_idx').on(table.productId, table.createdAt),
  index('stock_movements_order_item_idx').on(table.orderItemId),
  index('stock_movements_import_idx').on(table.importId),
  index('stock_movements_actor_idx').on(table.actorId),
  check('stock_movements_source_valid', sql`num_nonnulls(${table.orderItemId}, ${table.importId}) = 1`),
  check('stock_movements_delta_nonzero', sql`${table.quantityDelta} <> 0`),
  check('stock_movements_required_text', sql`btrim(${table.movementType}) <> '' and btrim(${table.operationKey}) <> ''`),
]);
