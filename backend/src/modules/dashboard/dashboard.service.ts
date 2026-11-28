import { and, gte, inArray, lt, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { orders } from '../../db/schema/index.js';

export interface DashboardDateRange {
  from?: string;
  to?: string;
}

export function createDashboardStore<T extends PgQueryResultHKT>(
  getDb: () => Pick<PgDatabase<T>, 'select'>,
) {
  return {
    async summary({ from, to }: DashboardDateRange) {
      const [counts] = await getDb().select({
        totalBills: sql`count(*)`.mapWith(Number),
        pendingBilling: sql`count(*) filter (where ${orders.status} = 'PENDING_BILLING')`.mapWith(Number),
        billed: sql`count(*) filter (where ${orders.status} = 'BILLED')`.mapWith(Number),
      }).from(orders).where(and(
        inArray(orders.status, ['PENDING_BILLING', 'BILLED']),
        from ? gte(orders.createdAt, sql`${from}::date::timestamp at time zone 'Asia/Kolkata'`) : undefined,
        to ? lt(orders.createdAt, sql`(${to}::date + 1)::timestamp at time zone 'Asia/Kolkata'`) : undefined,
      ));
      return counts;
    },
  };
}

export type DashboardStore = ReturnType<typeof createDashboardStore>;
