import { sql } from "drizzle-orm";
import { bigint, check, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

const singletonId = "00000000-0000-0000-0000-000000000001";

export const inventoryState = pgTable(
  "inventory_state",
  {
    id: uuid().default(singletonId).primaryKey(),
    revision: bigint({ mode: "bigint" })
      .default(sql`0`)
      .notNull(),
    stockImportGeneration: bigint('stock_import_generation', { mode: 'bigint' }).default(sql`0`).notNull(),
    resetRevision: bigint('reset_revision', { mode: 'bigint' }).default(sql`0`).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "inventory_state_singleton_id",
      sql`${table.id} = '${sql.raw(singletonId)}'::uuid`,
    ),
    check("inventory_state_revision_nonnegative", sql`${table.revision} >= 0`),
    check('inventory_state_import_generation_nonnegative', sql`${table.stockImportGeneration} >= 0`),
  ],
);
