import { sql } from "drizzle-orm";
import {
  check,
  bigint,
  boolean,
  index,
  integer,
  numeric,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { orders } from "./orders.js";
import { products } from "./products.js";

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid().defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    quantity: integer().notNull(),
    productNameSnapshot: text("product_name_snapshot").notNull(),
    packingSnapshot: text("packing_snapshot").notNull(),
    companyNameSnapshot: text("company_name_snapshot").notNull(),
    mrpSnapshot: numeric("mrp_snapshot", { precision: 12, scale: 2 }).notNull(),
    lineTotal: numeric('line_total', { precision: 24, scale: 2 })
      .generatedAlwaysAs(sql`"quantity" * "mrp_snapshot"`).notNull(),
    active: boolean().default(true).notNull(),
    deductionGeneration: bigint('deduction_generation', { mode: 'bigint' }),
    deductedQuantity: integer('deducted_quantity').default(0).notNull(),
  },
  (table) => [
    index("order_items_order_idx").on(table.orderId),
    unique("order_items_id_product_unique").on(table.id, table.productId),
    index("order_items_product_idx").on(table.productId),
    check("order_items_quantity_positive", sql`${table.quantity} > 0`),
    check('order_items_deducted_quantity_valid', sql`${table.deductedQuantity} between 0 and ${table.quantity}`),
    check(
      "order_items_mrp_valid",
      sql`${table.mrpSnapshot} >= 0 and ${table.mrpSnapshot} <> 'NaN'::numeric`,
    ),
    check(
      "order_items_snapshots_not_blank",
      sql`btrim(${table.productNameSnapshot}) <> '' and btrim(${table.packingSnapshot}) <> '' and btrim(${table.companyNameSnapshot}) <> ''`,
    ),
  ],
);
