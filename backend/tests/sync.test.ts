import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { createApp } from '../src/app.js';
import * as schema from '../src/db/schema/index.js';
import { createAuthService } from '../src/modules/auth/service.js';
import { createCatalogStore } from '../src/modules/catalog/catalog.service.js';
import { createCustomerStore } from '../src/modules/customers/customer.service.js';
import { createDashboardStore } from '../src/modules/dashboard/dashboard.service.js';
import { createOrderStore } from '../src/modules/orders/order.service.js';
import { createImportStore } from '../src/modules/stock-imports/stock-import.confirmation.js';
import { createCatalogReader } from '../src/modules/stock-imports/stock-import.service.js';
import { parseProductLedger } from '../src/modules/stock-imports/excel.parser.js';
import { createSyncVersionReader } from '../src/modules/sync/sync.routes.js';

const origin = 'https://frontend.example';
const pg = new PGlite();
const queries: string[] = [];
const db = drizzle(pg, { schema, logger: { logQuery(query) { queries.push(query); } } });
const getDb = () => db;
const auth = createAuthService(getDb, 'disposable sync integration signing key');
const app = createApp(origin, {
  auth, catalog: createCatalogStore(getDb), customers: createCustomerStore(getDb),
  orders: createOrderStore(getDb), importStore: createImportStore(getDb),
  dashboard: createDashboardStore(getDb), readSyncVersion: createSyncVersionReader(getDb),
  readCatalog: createCatalogReader(getDb),
});
const root = '/api/v1';
let token: string;
let refreshCookie: string;
let customerId: string;
const api = (verb: 'get' | 'post' | 'patch' | 'delete', path: string) => request(app)[verb](root + path).set('Authorization', 'Bearer ' + token);
const versions = async (inventoryRevision: string, customerRevision: string) =>
  api('get', '/sync/version').expect(200, { data: { inventoryRevision, customerRevision } });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  const password = 'test fixture password';
  await db.insert(schema.users).values({ username: 'fixture-user', passwordHash: await bcrypt.hash(password, 4) });
  const login = await request(app).post(root + '/auth/login').set('Origin', origin).set('X-CSRF-Protection', '1')
    .send({ username: 'fixture-user', password }).expect(200);
  token = login.body.data.accessToken;
  refreshCookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
}, 20_000);
afterAll(() => pg.close());

it('returns empty snapshots and independent versions with bodyless conditional responses', async () => {
  for (const path of ['/customers/version', '/customers/snapshot', '/inventory/version', '/inventory/snapshot', '/sync/version']) {
    await request(app).get(root + path).expect(401);
  }
  const start = queries.length;
  await versions('0', '1');
  expect(queries.slice(start)).toHaveLength(2);
  expect(queries[start + 1]).toMatch(/cross join "customer_state"/i);
  for (const [path, key, empty] of [
    ['/inventory', 'inventoryRevision', { companies: [], products: [] }],
    ['/customers', 'customerRevision', { customers: [] }],
  ] as const) {
    const version = await api('get', path + '/version').expect(200);
    const snapshot = await api('get', path + '/snapshot').expect(200).expect('Cache-Control', 'private, no-store');
    const initialRevision = key === 'customerRevision' ? '1' : '0';
    expect(version.body.data[key]).toBe(initialRevision);
    expect(snapshot.body.data).toMatchObject({ [key]: initialRevision, snapshotAt: version.body.data.updatedAt, ...empty });
    const offset = queries.length;
    const cached = await api('get', path + '/snapshot').set('If-None-Match', snapshot.headers.etag)
      .expect('ETag', snapshot.headers.etag).expect(304);
    expect(cached.text).toBe('');
    expect(queries.slice(offset).filter((query) => /^select/i.test(query))).toHaveLength(2);
  }
});

it('advances customer revision only on changes, excludes inactive rows and rolls back revisions and data together', async () => {
  const created = await api('post', '/customers').send({ name: 'Revision Store', address: 'Surat' }).expect(201);
  customerId = created.body.data.id;
  expect(created.body).toMatchObject({ previousCustomerRevision: '1', customerRevision: '2' });
  await api('patch', '/customers/' + customerId).send({ name: ' Revision   Store ' }).expect(200)
    .expect(({ body }) => expect(body).toMatchObject({ previousCustomerRevision: '2', customerRevision: '2' }));
  const [updated, during] = await Promise.all([
    api('patch', '/customers/' + customerId).send({ address: 'Pune' }).expect(200),
    api('get', '/customers/snapshot').expect(200),
  ]);
  expect(updated.body).toMatchObject({ previousCustomerRevision: '2', customerRevision: '3' });
  expect(during.body.data.customers[0].address).toBe(during.body.data.customerRevision === '2' ? 'Surat' : 'Pune');
  const removed = await api('delete', '/customers/' + customerId).expect(200);
  expect(removed.body).toMatchObject({ previousCustomerRevision: '3', customerRevision: '4', data: { active: false } });
  await api('get', '/customers/snapshot').set('If-None-Match', 'W/"customers-v3-3"').expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject({ customerRevision: '4', customers: [] }));
  await api('patch', '/customers/' + customerId + '/restore').expect(200)
    .expect(({ body }) => expect(body).toMatchObject({ previousCustomerRevision: '4', customerRevision: '5', data: { active: true } }));
  await pg.exec(`
    create function reject_customer_revision_fixture() returns trigger language plpgsql as $$
      begin raise exception 'fixture rollback'; end;
    $$;
    create trigger reject_customer_revision_fixture before update on customer_state
      for each row execute function reject_customer_revision_fixture();
  `);
  try {
    await api('patch', '/customers/' + customerId).send({ address: 'Failed address update' }).expect(500);
  } finally {
    await pg.exec('drop trigger reject_customer_revision_fixture on customer_state; drop function reject_customer_revision_fixture();');
  }
  await versions('0', '5');
  await api('get', '/customers/snapshot').expect(200).expect(({ body }) => {
    expect(body.data.customers).toMatchObject([{ id: customerId, address: 'Pune' }]);
    expect(body.data.customers[0]).not.toHaveProperty('gstin');
  });
});

it('preserves independent revisions through import, stock changes, billing, reads and replays', async () => {
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet([
    [], [], [], [], [], [], [], ['Product', 'Packing', 'Closing', 'MRP'], ['Fixture Company'],
    ['Fixture product', 'Box', 5, 1], ['Second item', 'Bag', 4, 2], [null, 'Total', 9], [null, 'Total', 9],
  ]), 'Sheet1');
  const file = write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer;
  const importRequestId = randomUUID();
  const confirm = (id: string, revision: string) => api('post', '/stock-imports/confirm')
    .field('fileChecksum', createHash('sha256').update(file).digest('hex'))
    .field('expectedInventoryRevision', revision).field('importRequestId', id).attach('file', file, 'ProductLedger.XLS');
  await api('post', '/stock-imports/preview').attach('file', file, 'ProductLedger.XLS').expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject({ inventoryRevision: '0', totalProducts: 2 }));
  await versions('0', '5');
  await confirm(importRequestId, '0').expect(200);
  const snapshot = await api('get', '/inventory/snapshot').expect(200);
  expect(snapshot.body.data.products).toMatchObject([{ stockQuantity: 5 }, { stockQuantity: 4 }]);
  const productId = snapshot.body.data.products[0].id;
  const secondId = snapshot.body.data.products[1].id;
  await api('patch', '/products/' + productId + '/image').send({ imagePath: 'images/fixture.png' }).expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject({ previousInventoryRevision: '1', inventoryRevision: '2' }));
  const orderRequest = { mutationRequestId: randomUUID(), customerId, items: [
    { productId, quantity: 2, expectedMrp: '1.00' },
    { productId: secondId, quantity: 1, expectedMrp: '2.00' },
  ] };
  const created = await api('post', '/orders').send(orderRequest).expect(201);
  expect(created.body.data).toMatchObject({ previousInventoryRevision: '2', inventoryRevision: '3',
    order: { totalAmount: '4.00' } });
  expect(Object.fromEntries(created.body.data.affectedProducts.map(
    ({ productId, stockQuantity }: { productId: string; stockQuantity: number }) => [productId, stockQuantity],
  ))).toEqual({ [productId]: 3, [secondId]: 3 });
  const id = created.body.data.order.id;
  await api('get', '/dashboard/summary').expect(200, { data: { totalBills: 1, pendingBilling: 1, billed: 0 } });
  await api('patch', '/orders/' + id).send({ mutationRequestId: randomUUID(), expectedOrderRevision: 1, notes: 'notes only' }).expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject({ previousInventoryRevision: '3', inventoryRevision: '3' }));
  await api('patch', '/orders/' + id + '/status').send({
    mutationRequestId: randomUUID(), expectedOrderRevision: 2, targetStatus: 'BILLED',
  }).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ inventoryRevision: '3', affectedProducts: [] }));
  await api('get', '/dashboard/summary').expect(200, { data: { totalBills: 1, pendingBilling: 0, billed: 1 } });
  await api('get', '/products?search=fixture').expect(200);
  await versions('3', '5');
  await api('patch', '/orders/' + id).send({
    mutationRequestId: randomUUID(), expectedOrderRevision: 3, items: [{ productId, quantity: 3 }],
  }).expect(200).expect(({ body }) => expect(body.data).toMatchObject({
    previousInventoryRevision: '3', inventoryRevision: '4',
    order: { totalAmount: '3.00', billingReconciliationRequired: true },
  }));
  const cancel = { mutationRequestId: randomUUID(), expectedOrderRevision: 4 };
  const cancellation = await api('post', '/orders/' + id + '/cancel').send(cancel).expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject({ inventoryRevision: '5', affectedProducts: [{ productId, stockQuantity: 5 }] }));
  await api('post', '/orders/' + id + '/cancel').send(cancel).expect(200, cancellation.body);
  await api('get', '/dashboard/summary').expect(200, { data: { totalBills: 0, pendingBilling: 0, billed: 0 } });
  await api('get', '/orders/' + id + '/invoice').expect(200).expect(({ body }) =>
    expect(body.data).toMatchObject({ documentType: 'ORDER_DOCUMENT', totalAmount: '3.00', status: 'CANCELLED' }));
  await api('get', '/orders/' + id + '/status-history').expect(200).expect(({ body }) =>
    expect(body.data.map((entry: { newStatus: string }) => entry.newStatus)).toEqual(['CANCELLED', 'BILLED']));
  await api('post', '/orders').send(orderRequest).expect(201, created.body);
  const [before] = await db.select().from(schema.inventoryState);
  await confirm(importRequestId, '0').expect(200);
  expect((await db.select().from(schema.inventoryState))[0]).toEqual(before);
  await confirm(randomUUID(), '5').expect(200);
  const [after] = await db.select().from(schema.inventoryState);
  expect(after.stockImportGeneration).toBe(before.stockImportGeneration + 1n);
  await versions('5', '5');
});

it('runs the catalog and order workflow at a larger synthetic inventory size and revokes the session', async () => {
  const productCount = 2_000;
  const book = utils.book_new();
  const rows = Array.from({ length: productCount }, (_, index) => ['Scale product ' + index, 'Box', 10, 2]);
  utils.book_append_sheet(book, utils.aoa_to_sheet([
    [], [], [], [], [], [], [], ['Product', 'Packing', 'Closing', 'MRP'], ['Scale Company'],
    ...rows, [null, 'Total', productCount * 10], [null, 'Total', productCount * 10],
  ]), 'Sheet1');
  const file = write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer;
  const metrics: Record<string, object> = {};
  async function measure<T>(name: string, task: () => PromiseLike<T>) {
    const start = performance.now();
    const offset = queries.length;
    const result = await task();
    metrics[name] = { ms: Math.round((performance.now() - start) * 100) / 100, statements: queries.length - offset };
    return result;
  }
  const parsed = await measure('parse', () => parseProductLedger(file));
  if (!parsed.valid) throw new Error('Synthetic workbook failed validation');
  const [actor] = await db.select({ id: schema.users.id }).from(schema.users);
  const [state] = await db.select({ revision: schema.inventoryState.revision }).from(schema.inventoryState);
  const scaleCustomer = await api('post', '/customers').send({ name: 'Scale Workflow Store' }).expect(201);
  const customerTotal = await db.$count(schema.customers);
  const imported = await measure('importTransaction', () => createImportStore(getDb).confirm({
    actorId: actor.id, fileName: 'ProductLedger.XLS', expectedInventoryRevision: state.revision,
    fileChecksum: createHash('sha256').update(file).digest('hex'), importRequestId: randomUUID(), ledger: parsed.ledger,
  }));
  expect(imported.kind).toBe('applied');
  const inventory = await measure('inventorySnapshot', () => api('get', '/inventory/snapshot').expect(200));
  expect(inventory.body.data.products).toHaveLength(productCount);
  await pg.exec("insert into customers (name) select 'Scale customer ' || item from generate_series(1, 1000) item");
  const customers = await measure('customerSnapshot', () => api('get', '/customers/snapshot').expect(200));
  expect(customers.body.data.customers).toHaveLength(customerTotal + 1_000);
  await measure('combinedVersion', () => api('get', '/sync/version').expect(200));
  const { id: productId } = inventory.body.data.products[0];
  const order = await measure('createOrder', () => api('post', '/orders').send({
    customerId: scaleCustomer.body.data.id, mutationRequestId: randomUUID(),
    items: [{ productId, quantity: 1, expectedMrp: '2.00' }],
  }).expect(201));
  const path = '/orders/' + order.body.data.order.id;
  await measure('editOrder', () => api('patch', path).send({
    mutationRequestId: randomUUID(), expectedOrderRevision: 1, items: [{ productId, quantity: 2 }],
  }).expect(200));
  await measure('dashboard', () => api('get', '/dashboard/summary').expect(200));
  await pg.exec('analyze customers');
  const plan = await pg.query<{ 'QUERY PLAN': string }>(
    'explain select id, name from customers where active order by lower(name), id limit 25',
  );
  console.info('Phase 12 local measurements', JSON.stringify({
    ...metrics, workbookBytes: file.length, inventoryBytes: Buffer.byteLength(inventory.text),
    customerBytes: Buffer.byteLength(customers.text), customerListPlan: plan.rows.map((row) => row['QUERY PLAN']),
  }));
  await request(app).post(root + '/auth/logout').set('Origin', origin).set('X-CSRF-Protection', '1')
    .set('Cookie', refreshCookie).expect(204);
  await api('get', '/sync/version').expect(401);
});

