import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../src/db/schema/index.js';

const postgres = new PGlite();
const db = drizzle(postgres, { schema });
const { companies, customers, inventoryState, orderItems, orders, products, stockImports, stockMovements, users } = schema;
const missingId = '00000000-0000-0000-0000-000000000099';
let companyId: string;
let productId: string;
let otherProductId: string;
let userId: string;
let orderId: string;
let orderItemId: string;

beforeAll(async () => {
  const migrationsFolder = fileURLToPath(new URL('../drizzle/', import.meta.url));
  await migrate(db, { migrationsFolder });
  await migrate(db, { migrationsFolder });

  const [company] = await db.insert(companies).values({ name: '  Sample   Company  ' }).returning();
  const [customer] = await db.insert(customers).values({ name: 'Sample Customer' }).returning();
  const [user] = await db.insert(users).values({
    username: 'fixture-user', passwordHash: 'fixture-hash',
  }).returning();
  const [product, otherProduct] = await db.insert(products).values([
    { companyId: company.id, name: 'Sample Product', packing: '10 ml', mrp: '7.25', stockQuantity: 2,
      reportedClosing: 2, imagePath: 'sample.webp' },
    { companyId: company.id, name: 'Sample Product', packing: '20 ml', mrp: '9.00', stockQuantity: 1,
      reportedClosing: 1 },
  ]).returning();
  const [order] = await db.insert(orders).values({
    customerId: customer.id, createdBy: user.id, status: 'PENDING_BILLING', idempotencyKey: 'fixture-order',
  }).returning();
  const [item] = await db.insert(orderItems).values({
    orderId: order.id, productId: product.id, quantity: 1, productNameSnapshot: product.name,
    packingSnapshot: product.packing, companyNameSnapshot: company.name, mrpSnapshot: product.mrp,
  }).returning();
  companyId = company.id;
  productId = product.id;
  otherProductId = otherProduct.id;
  userId = user.id;
  orderId = order.id;
  orderItemId = item.id;
}, 20_000);

afterAll(() => postgres.close());

async function expectSqlState(query: PromiseLike<unknown>, code: string) {
  await expect(async () => query).rejects.toMatchObject({ cause: { code } });
}

describe('PostgreSQL migration', () => {
  it('has a single initialized nonnegative inventory revision', async () => {
    expect(await db.select({ revision: inventoryState.revision }).from(inventoryState))
      .toEqual([{ revision: 0n }]);
    await expectSqlState(db.insert(inventoryState).values({}), '23505');
    await expectSqlState(db.insert(inventoryState).values({ id: missingId }), '23514');
    await expectSqlState(db.update(inventoryState).set({ revision: -1n }), '23514');
  });

  it('rejects duplicate normalized companies and products independent of price or stock', async () => {
    await expectSqlState(db.insert(companies).values({ name: '\tSAMPLE COMPANY\n' }), '23505');
    await expectSqlState(db.insert(products).values({
      companyId, name: ' SAMPLE   product ', packing: ' 10\tML ', mrp: '99.00',
      stockQuantity: 0, reportedClosing: 0,
    }), '23505');
  });

  it('rejects negative stock, invalid money and nonpositive order quantities', async () => {
    await expectSqlState(db.update(products).set({ stockQuantity: -1 }).where(eq(products.id, productId)), '23514');
    await expectSqlState(db.update(products).set({ reportedClosing: -1 }).where(eq(products.id, productId)), '23514');
    await expectSqlState(db.update(products).set({ mrp: 'NaN' }).where(eq(products.id, productId)), '23514');
    await expectSqlState(db.update(orderItems).set({ quantity: 0 }).where(eq(orderItems.id, orderItemId)), '23514');
  });

  it('rejects an unrecognized order status at the database boundary', async () => {
    await expectSqlState(db.update(orders).set({ status: 'INVALID' }).where(eq(orders.id, orderId)), '23514');
    expect((await db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId)))[0]?.status)
      .toBe('PENDING_BILLING');
  });

  it('requires valid foreign keys and rejects destructive deletes of historical references', async () => {
    await expectSqlState(db.update(products).set({ companyId: missingId }).where(eq(products.id, productId)), '23503');
    await expectSqlState(db.delete(companies).where(eq(companies.id, companyId)), '23001');
    await expectSqlState(db.delete(products).where(eq(products.id, productId)), '23001');
    await expectSqlState(db.delete(orders).where(eq(orders.id, orderId)), '23001');
    await expectSqlState(db.insert(stockMovements).values({
      productId: otherProductId, orderItemId, actorId: userId, quantityDelta: -1,
      movementType: 'fixture-movement', operationKey: 'fixture-movement',
    }), '23503');
  });

  it('requires owner reconciliation metadata for an applied import', async () => {
    const record = {
      actorId: userId, fileName: 'ProductLedger.XLS', sha256: 'a'.repeat(64), status: 'fixture-status',
      baseRevision: 0n, appliedRevision: 1n, appliedAt: new Date(), idempotencyKey: 'fixture-import',
    };
    await expectSqlState(db.insert(stockImports).values(record), '23514');
    await db.insert(stockImports).values({ ...record, ownerReconciledAt: record.appliedAt });
    await expectSqlState(db.insert(stockImports).values({
      ...record, ownerReconciledAt: record.appliedAt, idempotencyKey: 'fixture-import-retry',
    }), '23505');
  });

  it('preserves IDs, image paths and order snapshots during soft deletion and reactivation', async () => {
    await db.transaction(async (tx) => {
      await tx.update(companies).set({ active: false }).where(eq(companies.id, companyId));
      await tx.update(products).set({ active: false }).where(eq(products.id, productId));
    });
    expect(await db.select().from(products).where(eq(products.id, productId)))
      .toMatchObject([{ id: productId, active: false, imagePath: 'sample.webp' }]);
    await expectSqlState(db.insert(products).values({
      companyId, name: 'Sample Product', packing: '10 ml', mrp: '1.00',
      stockQuantity: 2, reportedClosing: 2,
    }), '23505');

    await db.transaction(async (tx) => {
      await tx.update(companies).set({ active: true }).where(eq(companies.id, companyId));
      await tx.update(products).set({ active: true, stockQuantity: 3, mrp: '8.00' })
        .where(eq(products.id, productId));
    });
    expect(await db.select().from(companies).where(eq(companies.id, companyId)))
      .toMatchObject([{ id: companyId, active: true }]);
    expect(await db.select().from(products).where(eq(products.id, productId)))
      .toMatchObject([{ id: productId, active: true, imagePath: 'sample.webp', mrp: '8.00' }]);
    expect(await db.select().from(orderItems).where(eq(orderItems.id, orderItemId)))
      .toMatchObject([{ orderId, productId, productNameSnapshot: 'Sample Product',
        packingSnapshot: '10 ml', mrpSnapshot: '7.25' }]);
  });
});
