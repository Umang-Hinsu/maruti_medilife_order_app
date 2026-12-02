import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../../db/schema/index.js';
import { matchesSnapshotETag } from '../sync/snapshot.js';
import type { CustomerCreate, CustomerQuery, CustomerUpdate } from './customer.validation.js';

const { customers, customerState } = schema;
const lowerName = sql`lower(${customers.name})`;
const listFields = {
  id: customers.id, name: customers.name, address: customers.address,
  active: customers.active, updatedAt: customers.updatedAt,
};

const detailFields = { ...listFields, createdAt: customers.createdAt };

export function createCustomerStore<T extends PgQueryResultHKT>(
  getDb: () => PgDatabase<T, typeof schema>,
) {
  async function readState(db: Pick<PgDatabase<T>, 'select'>, lock = false) {
    const query = db.select().from(customerState);
    const [state] = await (lock ? query.for('update') : query);
    if (!state) throw new Error('Customer revision row is missing');
    return state;
  }

  async function revisionResult(db: Pick<PgDatabase<T>, 'update'>,
    state: typeof customerState.$inferSelect, updatedAt?: Date) {
    const revision = state.revision + (updatedAt ? 1n : 0n);
    if (updatedAt) {
      await db.update(customerState).set({ revision, updatedAt }).where(eq(customerState.id, state.id));
    }
    return { previousCustomerRevision: state.revision.toString(), customerRevision: revision.toString() };
  }
  async function duplicateWarnings(db: Pick<PgDatabase<T>, 'select'>, customer: Pick<typeof customers.$inferSelect, 'id' | 'name'>) {
    const candidates = await db.select({ id: customers.id, active: customers.active })
      .from(customers).where(and(ne(customers.id, customer.id), sql`${lowerName} = lower(${customer.name}::text)`))
      .orderBy(asc(lowerName), asc(customers.id)).limit(11);

    if (!candidates.length) return [];
    return [{
      code: 'POSSIBLE_DUPLICATE_CUSTOMER',
      message: 'Other customer records have the same party name.',
      truncated: candidates.length > 10,
      matches: candidates.slice(0, 10).map((match) => ({
        id: match.id, active: match.active,
        fields: ['name'],
      })),
    }];
  }

  return {
    async version() {
      const state = await readState(getDb());
      return { customerRevision: state.revision.toString(), updatedAt: state.updatedAt };
    },

    snapshot(ifNoneMatch?: string) {
      return getDb().transaction(async (tx) => {
        const state = await readState(tx);
        const customerRevision = state.revision.toString();
        const etag = `W/"customers-v3-${customerRevision}"`;
        if (matchesSnapshotETag(ifNoneMatch, etag)) return { etag };
        const activeCustomers = await tx.select(listFields).from(customers).where(eq(customers.active, true))
          .orderBy(asc(lowerName), asc(customers.id));
        return { etag, data: { customerRevision, snapshotAt: state.updatedAt, customers: activeCustomers } };
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    },

    async list({ active, search, page, limit }: CustomerQuery) {
      const matches = search ? sql`strpos(${lowerName}, lower(${search}::text)) > 0` : undefined;
      const rows = await getDb().select(listFields).from(customers)
        .where(and(active === 'all' ? undefined : eq(customers.active, active === 'true'), matches))
        .orderBy(asc(lowerName), asc(customers.id)).limit(limit + 1).offset((page - 1) * limit);
      return { data: rows.slice(0, limit), pagination: { page, limit, hasMore: rows.length > limit } };
    },

    async get(id: string) {
      const [customer] = await getDb().select(detailFields).from(customers).where(eq(customers.id, id));
      return customer;
    },

    create(input: CustomerCreate) {
      return getDb().transaction(async (tx) => {
        const state = await readState(tx, true);
        const updatedAt = new Date();
        const [customer] = await tx.insert(customers).values({ ...input, updatedAt, createdAt: updatedAt }).returning(detailFields);
        return { data: customer, warnings: await duplicateWarnings(tx, customer), ...await revisionResult(tx, state, updatedAt) };
      }, { isolationLevel: 'read committed' });
    },

    update(id: string, input: CustomerUpdate) {
      return getDb().transaction(async (tx) => {
        const state = await readState(tx, true);
        const [previous] = await tx.select(detailFields).from(customers).where(eq(customers.id, id));
        if (!previous) return;
        const changed = (Object.keys(input) as Array<keyof CustomerUpdate>).some((key) => input[key] !== previous[key]);
        const updatedAt = changed ? new Date() : undefined;
        const [customer] = changed
          ? await tx.update(customers).set({ ...input, updatedAt }).where(eq(customers.id, id)).returning(detailFields)
          : [previous];
        return { data: customer, warnings: await duplicateWarnings(tx, customer), ...await revisionResult(tx, state, updatedAt) };
      }, { isolationLevel: 'read committed' });
    },

    setActive(id: string, active: boolean) {
      return getDb().transaction(async (tx) => {
        const state = await readState(tx, true);
        const [previous] = await tx.select(detailFields).from(customers).where(eq(customers.id, id));
        if (!previous) return;
        const changed = previous.active !== active;
        const updatedAt = changed ? new Date() : undefined;
        const [customer] = changed
          ? await tx.update(customers).set({ active, updatedAt }).where(eq(customers.id, id)).returning(detailFields)
          : [previous];
        return { data: customer, ...await revisionResult(tx, state, updatedAt) };
      }, { isolationLevel: 'read committed' });
    },
  };
}

export type CustomerStore = ReturnType<typeof createCustomerStore>;
