import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema/index.js';

export type InventoryDatabase<T extends PgQueryResultHKT> = PgDatabase<T, typeof schema>;

export async function readInventoryState<T extends PgQueryResultHKT>(
  db: Pick<InventoryDatabase<T>, 'select'>, lock = false,
) {
  const query = db.select().from(schema.inventoryState);
  const [state] = await (lock ? query.for('update') : query);
  if (!state) throw new Error('Inventory revision row is missing');
  return state;
}
