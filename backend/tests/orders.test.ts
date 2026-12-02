import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { createApp } from '../src/app.js';
import * as schema from '../src/db/schema/index.js';
import { createAuthService } from '../src/modules/auth/service.js';
import { createOrderStore } from '../src/modules/orders/order.service.js';
import { createImportStore } from '../src/modules/stock-imports/stock-import.confirmation.js';

const pg = new PGlite();
const db = drizzle(pg, { schema });
const origin = 'https://frontend.example';
const auth = createAuthService(() => db, 'orders integration test signing key over 32 characters');
const app = createApp(origin, { auth, orders: createOrderStore(() => db), importStore: createImportStore(() => db) });
const root = '/api/v1/orders';
let token: string;
let secondToken: string;
let userId: string;
const get = (path = '') => request(app).get(root + path).set('Authorization', 'Bearer ' + token);
const post = (path: string, body: object) => request(app).post(root + path).set('Authorization', 'Bearer ' + token).send(body);
const patch = (id: string, body: object) => request(app).patch(root + '/' + id).set('Authorization', 'Bearer ' + token).send(body);
const item = (productId: string, quantity: number, expectedMrp?: string) => ({ productId, quantity, expectedMrp });
const payload = (customerId: string, items: ReturnType<typeof item>[]) => ({ mutationRequestId: randomUUID(), customerId, items });
const edit = (id: string, expectedOrderRevision: number, fields: object) =>
  patch(id, { mutationRequestId: randomUUID(), expectedOrderRevision, ...fields });
const cancelBody = (expectedOrderRevision: number) => ({ mutationRequestId: randomUUID(), expectedOrderRevision });
const code = (expected: string) => ({ body }: { body: { error: { code: string } } }) => expect(body.error.code).toBe(expected);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  const password = 'fixture password';
  const [user] = await db.insert(schema.users).values({ username: 'fixture-user', passwordHash: await bcrypt.hash(password, 4) }).returning();
  userId = user.id;
  const login = await request(app).post('/api/v1/auth/login').set('Origin', origin).set('X-CSRF-Protection', '1')
    .send({ username: user.username, password }).expect(200);
  token = login.body.data.accessToken;
  const [second] = await db.insert(schema.users).values({
    username: 'second-fixture-user', passwordHash: await bcrypt.hash(password, 4),
  }).returning();
  const secondLogin = await request(app).post('/api/v1/auth/login').set('Origin', origin).set('X-CSRF-Protection', '1')
    .send({ username: second.username, password }).expect(200);
  secondToken = secondLogin.body.data.accessToken;
}, 20_000);
afterAll(() => pg.close());

async function seed(label: string, stock = 10) {
  const [company] = await db.insert(schema.companies).values({ name: label + ' Company' }).returning();
  const [customer] = await db.insert(schema.customers).values({ name: label + ' Store', address: 'Surat' }).returning();
  const [a, b] = await db.insert(schema.products).values([
    { companyId: company.id, name: 'Alpha', packing: 'Box', stockQuantity: stock, reportedClosing: stock, mrp: '0.10' },
    { companyId: company.id, name: 'Beta', packing: 'Bag', stockQuantity: stock, reportedClosing: stock, mrp: '0.20' },
  ]).returning();
  return { company, customer, a, b };
}
const inventory = async () => (await db.select().from(schema.inventoryState))[0];
const stock = async (id: string) => (await db.select().from(schema.products).where(eq(schema.products.id, id)))[0].stockQuantity;

function fileFor(company: string, rows: [string, string, number, number][]) {
  const closing = rows.reduce((total, row) => total + row[2], 0);
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet([
    [], [], [], [], [], [], [], ['Product', 'Packing', 'Closing', 'MRP'],
    [company], ...rows, [null, 'Total', closing], [null, 'Total', closing],
  ]), 'Sheet1');
  return write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer;
}
const confirm = (file: Buffer, revision: bigint) => request(app).post('/api/v1/stock-imports/confirm')
  .set('Authorization', 'Bearer ' + token).field('fileChecksum', createHash('sha256').update(file).digest('hex'))
  .field('expectedInventoryRevision', String(revision)).field('importRequestId', randomUUID()).attach('file', file, 'ProductLedger.XLS');

it('requires auth for every route and confirms multiple products using exact MRP arithmetic', async () => {
  const { customer, a, b } = await seed('Exact');
  const input = payload(customer.id, [item(a.id, 3, '0.1'), item(b.id, 2, '0.20')]);
  for (const [method, path] of [['get', ''], ['get', '/' + randomUUID()], ['post', ''],
    ['patch', '/' + randomUUID()], ['post', '/' + randomUUID() + '/cancel'], ['post', '/' + randomUUID() + '/reconcile']] as const) {
    await request(app)[method](root + path).expect(401);
  }
  const before = await inventory();
  const first = await post('', input).expect(201);
  const result = first.body.data;
  expect(result.order).toMatchObject({
    orderNumber: 'ORD-000001', status: 'PENDING_BILLING', totalQuantity: '5', totalAmount: '0.70',
    revision: 1, customerSnapshot: { name: customer.name, address: 'Surat' },
    items: [{ lineTotal: '0.30', mrpSnapshot: '0.10' }, { lineTotal: '0.40', mrpSnapshot: '0.20' }],
  });
  expect(result.inventoryRevision).toBe(String(before.revision + 1n));
  expect(await stock(a.id)).toBe(7);
  expect(await stock(b.id)).toBe(8);
  // Model a timeout where the client never received confirmation and retries its original request.
  const retry = await post('', { ...input, items: [...input.items].reverse() }).expect(201);
  expect(retry.body).toEqual(first.body);
  await post('', { ...input, notes: 'different request' }).expect(409).expect(code('IDEMPOTENCY_CONFLICT'));
  expect(await stock(a.id)).toBe(7);
  await post('', payload(customer.id, [item(b.id, 1, '0.20')])).expect(201)
    .expect(({ body }) => expect(body.data.order.orderNumber).toBe('ORD-000002'));
  for (const term of ['ORD-000001', '000001']) {
    await get('?search=' + term).expect(200)
      .expect(({ body }) => expect(body.data.map(({ id }: { id: string }) => id)).toEqual([result.order.id]));
  }
  await get('/' + result.order.id + '/invoice').expect(200)
    .expect(({ body }) => expect(body.data.orderNumber).toBe('ORD-000001'));
});

it('rejects inactive customers, inactive products, changed MRP and insufficient stock', async () => {
  const { customer, company, a } = await seed('Validation', 2);
  const before = await inventory();
  await post('', payload(customer.id, [item(a.id, 3, '0.10')])).expect(409).expect(({ body }) => {
    expect(body.error).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { productId: a.id, availableQuantity: 2 } });
  });
  await post('', payload(customer.id, [item(a.id, 1, '0.11')])).expect(409).expect(({ body }) => {
    expect(body.error).toMatchObject({ code: 'PRICE_CHANGED', details: { expectedMrp: '0.11', currentMrp: '0.10' } });
  });
  await post('', payload(customer.id, [item(a.id, 1, '0.1'), item(a.id, 1, '0.1')])).expect(400);
  for (const quantity of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    await post('', payload(customer.id, [item(a.id, quantity, '0.1')])).expect(400);
  }
  await post('', payload(customer.id, [item('invalid-product-id', 1, '0.1')])).expect(400);
  await db.update(schema.products).set({ active: false }).where(eq(schema.products.id, a.id));
  await post('', payload(customer.id, [item(a.id, 1, '0.1')])).expect(409).expect(code('PRODUCT_INACTIVE'));
  await db.update(schema.products).set({ active: true }).where(eq(schema.products.id, a.id));
  await db.update(schema.companies).set({ active: false }).where(eq(schema.companies.id, company.id));
  await post('', payload(customer.id, [item(a.id, 1, '0.1')])).expect(409).expect(code('PRODUCT_INACTIVE'));
  await db.update(schema.customers).set({ active: false }).where(eq(schema.customers.id, customer.id));
  await post('', payload(customer.id, [item(a.id, 1, '0.1')])).expect(409).expect(code('CUSTOMER_INACTIVE'));
  expect(await inventory()).toEqual(before);
  expect(await stock(a.id)).toBe(2);
});

it('serializes orders competing for the same stock and concurrent duplicate submissions', async () => {
  const { customer, a } = await seed('Race', 3);
  const first = payload(customer.id, [item(a.id, 2, '0.1')]);
  const second = payload(customer.id, [item(a.id, 2, '0.1')]);
  const competing = request(app).post(root).set('Authorization', 'Bearer ' + secondToken).send(second);
  const results = await Promise.all([post('', first), post('', first), competing]);
  const successes = results.filter(({ status }) => status === 201);
  expect(successes.length).toBeGreaterThan(0);
  expect(new Set(successes.map(({ body }) => body.data.order.id)).size).toBe(1);
  expect(results.filter(({ status }) => status === 409).every(({ body }) => body.error.code === 'INSUFFICIENT_STOCK')).toBe(true);
  expect(await stock(a.id)).toBe(1);
});

it('replays a committed order after the original HTTP response times out', async () => {
  const { customer, a } = await seed('Timeout');
  const store = createOrderStore(() => db);
  let committed = false;
  let release!: () => void;
  const holdResponse = new Promise<void>((resolve) => { release = resolve; });
  const delayedApp = createApp(origin, { auth, orders: {
    ...store,
    async mutate(actorId, operation) {
      const result = await store.mutate(actorId, operation);
      committed = true;
      await holdResponse;
      return result;
    },
  } });
  const input = payload(customer.id, [item(a.id, 2, '0.10')]);
  try {
    await expect(request(delayedApp).post(root).set('Authorization', 'Bearer ' + token)
      .send(input).timeout(1000)).rejects.toMatchObject({ code: 'ECONNABORTED' });
    expect(committed).toBe(true);
    await post('', input).expect(201);
    expect(await stock(a.id)).toBe(8);
  } finally {
    release();
  }
});

it('edits quantities, adds and removes items, preserves snapshots and flags billed changes', async () => {
  const { customer, a, b } = await seed('Historical');
  const created = await post('', payload(customer.id, [item(a.id, 4, '0.1')])).expect(201);
  const id = created.body.data.order.id;
  const orderNumber = created.body.data.order.orderNumber;
  await db.update(schema.products).set({ mrp: '9.00' }).where(eq(schema.products.id, a.id));
  await edit(id, 1, { items: [item(a.id, 6), item(b.id, 2, '0.2')] }).expect(200).expect(({ body }) => {
    expect(body.data.order).toMatchObject({ id, orderNumber, totalAmount: '1.00', revision: 2 });
  });
  expect(await stock(a.id)).toBe(4);
  expect(await stock(b.id)).toBe(8);
  await edit(id, 1, { notes: 'stale' }).expect(409).expect(code('ORDER_VERSION_CONFLICT'));
  await db.update(schema.orders).set({ status: 'BILLED' }).where(eq(schema.orders.id, id));
  await edit(id, 2, { items: [item(a.id, 1)], notes: ' changed ' }).expect(200).expect(({ body }) => {
    expect(body.data.order).toMatchObject({ id, orderNumber, status: 'BILLED', billingReconciliationRequired: true, totalAmount: '0.10', notes: 'changed' });
  });
  expect(await stock(a.id)).toBe(9);
  expect(await stock(b.id)).toBe(10);
  await db.update(schema.customers).set({ name: 'Renamed', active: false }).where(eq(schema.customers.id, customer.id));
  await db.update(schema.products).set({ name: 'Renamed Product', active: false }).where(eq(schema.products.id, a.id));
  const body = cancelBody(3);
  const cancelled = await post('/' + id + '/cancel', body).expect(200);
  expect(cancelled.body.data.order).toMatchObject({
    id, orderNumber, status: 'CANCELLED', billingReconciliationRequired: true, customerSnapshot: { name: customer.name },
    items: [{ quantity: 1, productNameSnapshot: a.name, mrpSnapshot: '0.10' }],
  });
  expect(await stock(a.id)).toBe(10);
  await post('/' + id + '/cancel', body).expect(200, cancelled.body);
  await post('/' + id + '/cancel', cancelBody(4)).expect(409).expect(code('ORDER_CANCELLED'));
  await edit(id, 4, { notes: 'later' }).expect(409).expect(code('ORDER_CANCELLED'));
  await get('/' + id).expect(200).expect(({ body }) => expect(body.data.items[0].productNameSnapshot).toBe(a.name));
  await get('?search=historical&status=CANCELLED&customerId=' + customer.id + '&createdBy=' + userId + '&sort=oldest&limit=1&from=2000-01-01T00:00:00Z&to=2099-01-01T00:00:00Z')
    .expect(200).expect(({ body }) => expect(body.data[0].id).toBe(id));
  await get('?search=' + created.body.data.order.orderNumber + '&page=2&limit=1')
    .expect(200).expect(({ body }) => expect(body.data).toEqual([]));
});

it('cancels a pending order and rolls back a failure after order and stock writes', async () => {
  const { customer, a } = await seed('Rollback');
  const created = await post('', payload(customer.id, [item(a.id, 2, '0.1')])).expect(201);
  await post('/' + created.body.data.order.id + '/cancel', cancelBody(1)).expect(200);
  expect(await stock(a.id)).toBe(10);
  const before = await inventory();
  const orderCount = (await db.select().from(schema.orders)).length;
  const movementCount = (await db.select().from(schema.stockMovements)).length;
  const input = payload(customer.id, [item(a.id, 1, '0.1')]);
  await pg.exec(`
    create function reject_order_fixture() returns trigger language plpgsql as $$
      begin raise exception 'fixture rollback'; end;
    $$;
    create trigger reject_order_fixture before insert on order_mutations for each row execute function reject_order_fixture();
  `);
  try {
    await post('', input).expect(500);
  } finally {
    await pg.exec('drop trigger reject_order_fixture on order_mutations; drop function reject_order_fixture();');
  }
  expect(await stock(a.id)).toBe(10);
  expect(await inventory()).toEqual(before);
  expect((await db.select().from(schema.orders)).length).toBe(orderCount);
  expect((await db.select().from(schema.stockMovements)).length).toBe(movementCount);
  const expected = Number(created.body.data.order.orderNumber.slice(4)) + 2;
  await post('', input).expect(201)
    .expect(({ body }) => expect(body.data.order.orderNumber).toBe('ORD-' + String(expected).padStart(6, '0')));
});

it('requires explicit cross-import edit and cancellation decisions and audits zero or partial restoration', async () => {
  const { customer, company, a, b } = await seed('Generation');
  const created = await post('', payload(customer.id, [item(a.id, 4, '0.1'), item(b.id, 2, '0.2')])).expect(201);
  const id = created.body.data.order.id;
  const imported = fileFor(company.name, [[a.name, a.packing, 6, 0.1]]);
  const before = await inventory();
  await confirm(imported, before.revision).expect(200);
  const afterImport = await inventory();
  await confirm(imported, afterImport.revision).expect(200);
  const afterNoop = await inventory();
  expect(afterNoop.revision).toBe(afterImport.revision);
  expect(afterNoop.stockImportGeneration).toBe(afterImport.stockImportGeneration + 1n);

  await edit(id, 1, { items: [item(a.id, 5), item(b.id, 2)] }).expect(200);
  expect(await stock(a.id)).toBe(5);
  const conflict = await edit(id, 2, { items: [item(a.id, 2), item(b.id, 2)] }).expect(409)
    .expect(code('STOCK_RECONCILIATION_REQUIRED'));
  expect(conflict.body.error.details.products).toEqual([{ productId: a.id, quantity: 2, automaticRestoreQuantity: 1 }]);
  const editResolution = {
    ...cancelBody(2), expectedStockImportGeneration: String(afterNoop.stockImportGeneration),
    reason: 'Reviewed the source closing quantities', restorations: [{ productId: a.id, quantity: 1 }],
    action: { kind: 'edit', changes: { items: [item(a.id, 2), item(b.id, 2)] } },
  };
  await post('/' + id + '/reconcile', { ...editResolution, expectedStockImportGeneration: '0' })
    .expect(409).expect(code('STOCK_RECONCILIATION_REQUIRED'));
  await post('/' + id + '/reconcile', { ...editResolution, expectedOrderRevision: 1 })
    .expect(409).expect(code('ORDER_VERSION_CONFLICT'));
  const adjusted = await post('/' + id + '/reconcile', editResolution).expect(200);
  expect(await stock(a.id)).toBe(7);
  await post('/' + id + '/reconcile', editResolution).expect(200, adjusted.body);
  await post('/' + id + '/cancel', cancelBody(3)).expect(409).expect(code('STOCK_RECONCILIATION_REQUIRED'));
  const close = {
    ...cancelBody(3), expectedStockImportGeneration: String(afterNoop.stockImportGeneration),
    reason: 'Alpha was reflected in the import. Beta requires one unit restored.',
    restorations: [{ productId: a.id, quantity: 0 }, { productId: b.id, quantity: 1 }], action: { kind: 'cancel' },
  };
  const cancelled = await post('/' + id + '/reconcile', close).expect(200);
  expect(cancelled.body.data).toMatchObject({ order: { status: 'CANCELLED' }, affectedProducts: [{ productId: b.id, active: false }] });
  expect(await stock(a.id)).toBe(7);
  expect(await stock(b.id)).toBe(9);
  const [audit] = await db.select().from(schema.orderMutations).where(eq(schema.orderMutations.requestId, close.mutationRequestId));
  expect(audit.audit).toMatchObject({ reason: close.reason, stockImportGeneration: close.expectedStockImportGeneration });
});

it('serializes a competing Excel confirmation with a new order', async () => {
  const { customer, company, a } = await seed('Import Race', 3);
  const before = await inventory();
  const file = fileFor(company.name, [[a.name, a.packing, 0, 0.1]]);
  const [order, imported] = await Promise.all([
    post('', payload(customer.id, [item(a.id, 3, '0.1')])), confirm(file, before.revision),
  ]);
  if (order.status === 201) {
    expect(imported.status).toBe(409);
    expect(imported.body.error.code).toBe('STALE_INVENTORY_REVISION');
  } else {
    expect(imported.status).toBe(200);
    expect(order.status).toBe(409);
    expect(order.body.error.code).toBe('INSUFFICIENT_STOCK');
  }
  expect(await stock(a.id)).toBe(0);
});

it.each(['edit', 'cancel'] as const)('serializes import confirmation against order %s', async (action) => {
  const { customer, company, a } = await seed('Import ' + action, 10);
  const created = await post('', payload(customer.id, [item(a.id, 3, '0.10')])).expect(201);
  const path = '/' + created.body.data.order.id;
  const before = await inventory();
  const [changed, imported] = await Promise.all([
    action === 'edit' ? edit(created.body.data.order.id, 1, { items: [item(a.id, 2)] }) : post(path + '/cancel', cancelBody(1)),
    confirm(fileFor(company.name, [[a.name, a.packing, 4, 0.1]]), before.revision),
  ]);
  if (changed.status === 200) {
    expect(imported.status).toBe(409);
    code('STALE_INVENTORY_REVISION')(imported);
    expect(await stock(a.id)).toBe(action === 'edit' ? 8 : 10);
  } else {
    expect(imported.status).toBe(200);
    expect(changed.status).toBe(409);
    code('STOCK_RECONCILIATION_REQUIRED')(changed);
    expect(await stock(a.id)).toBe(4);
  }
  expect((await inventory()).revision).toBe(before.revision + 1n);
});

it('accepts only one of two users editing the same order revision and replays concurrent cancellation', async () => {
  const { customer, a } = await seed('Two User Edit');
  const created = await post('', payload(customer.id, [item(a.id, 3, '0.10')])).expect(201);
  const { id } = created.body.data.order;
  const result = await Promise.all([
    edit(id, 1, { items: [item(a.id, 2)] }),
    request(app).patch(root + '/' + id).set('Authorization', 'Bearer ' + secondToken)
      .send({ mutationRequestId: randomUUID(), expectedOrderRevision: 1, items: [item(a.id, 4)] }),
  ]);
  expect(result.map(({ status }) => status).sort()).toEqual([200, 409]);
  code('ORDER_VERSION_CONFLICT')(result.find(({ status }) => status === 409)!);
  const before = await inventory();
  const cancellation = cancelBody(2);
  const [first, second] = await Promise.all([
    post('/' + id + '/cancel', cancellation).expect(200),
    post('/' + id + '/cancel', cancellation).expect(200),
  ]);
  expect(first.body).toEqual(second.body);
  expect(await stock(a.id)).toBe(10);
  expect((await inventory()).revision).toBe(before.revision + 1n);
});

const billing = (id: string, body: object) => request(app).patch(root + '/' + id + '/status')
  .set('Authorization', 'Bearer ' + token).send(body);
const billingBody = (expectedOrderRevision: number, targetStatus: string, fields = {}) =>
  ({ mutationRequestId: randomUUID(), expectedOrderRevision, targetStatus, ...fields });
const movements = () => db.select().from(schema.stockMovements).orderBy(schema.stockMovements.id);

it('marks an order billed, reopens it, and preserves references without touching inventory', async () => {
  const { customer, a } = await seed('Billing');
  const created = await post('', payload(customer.id, [item(a.id, 3, '0.10')])).expect(201);
  const id = created.body.data.order.id;
  await request(app).patch(root + '/' + id + '/status').expect(401);
  await request(app).get(root + '/' + id + '/status-history').expect(401);
  await request(app).get(root + '/' + id + '/invoice').expect(401);
  await request(app).post(root + '/' + id + '/billing-reconciliation/acknowledge').expect(401);
  const before = await inventory();
  const beforeMovements = await movements();

  await billing(id, billingBody(1, 'CANCELLED')).expect(400);
  await billing(id, billingBody(1, 'PENDING_BILLING')).expect(409).expect(code('INVALID_STATUS_TRANSITION'));
  const billingRequest = billingBody(1, 'BILLED', { externalBillNumber: ' PC-041 ', billingNotes: 'entered externally' });
  const first = await billing(id, billingRequest).expect(200);
  expect(first.body.data).toMatchObject({
    order: { id, orderNumber: created.body.data.order.orderNumber, status: 'BILLED', revision: 2, externalBillNumber: 'PC-041', billingNotes: 'entered externally',
      billedAt: expect.any(String), billedBy: userId, totalAmount: '0.30' },
    inventoryRevision: String(before.revision), affectedProducts: [],
  });
  expect(first.body.data.order.items).toEqual(created.body.data.order.items);
  await billing(id, billingRequest).expect(200, first.body);
  await billing(id, { ...billingRequest, externalBillNumber: 'OTHER' }).expect(409).expect(code('IDEMPOTENCY_CONFLICT'));
  await billing(id, billingBody(1, 'PENDING_BILLING')).expect(409).expect(code('ORDER_VERSION_CONFLICT'));

  await billing(id, billingBody(2, 'PENDING_BILLING', { reason: 'External correction needed' })).expect(200)
    .expect(({ body }) => expect(body.data.order).toMatchObject({ id, orderNumber: created.body.data.order.orderNumber,
      revision: 3, status: 'PENDING_BILLING', externalBillNumber: 'PC-041' }));
  await billing(id, billingBody(3, 'BILLED', { externalBillNumber: 'PC-042' })).expect(200);
  const history = await get('/' + id + '/status-history?limit=2').expect(200);
  expect(history.body.pagination).toMatchObject({ hasMore: true });
  expect(history.body.data).toMatchObject([
    { previousStatus: 'PENDING_BILLING', newStatus: 'BILLED', orderRevision: 4, billingReference: { externalBillNumber: 'PC-042' } },
    { previousStatus: 'BILLED', newStatus: 'PENDING_BILLING', orderRevision: 3,
      reason: 'External correction needed', changedBy: { id: userId, username: 'fixture-user' },
      billingReference: { externalBillNumber: 'PC-041' } },
  ]);
  await get('/' + id + '/status-history?limit=2&page=2').expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject([{ orderRevision: 2, billingReference: { externalBillNumber: 'PC-041' } }]));
  await get('/' + randomUUID() + '/status-history').expect(404);

  await db.update(schema.products).set({ mrp: '9.99', name: 'Changed name' }).where(eq(schema.products.id, a.id));
  const invoice = await get('/' + id + '/invoice').expect('Cache-Control', 'private, no-store').expect(200);
  expect(invoice.body.data).toMatchObject({
    businessName: 'Maruti Medilife', documentType: 'ORDER_DOCUMENT', officialTaxInvoice: false,
    orderDate: created.body.data.order.createdAt, orderNumber: created.body.data.order.orderNumber,
    externalBillNumber: 'PC-042', status: 'BILLED', customer: { name: customer.name },
    orderRevision: 4, billingReconciliationRequired: false,
    items: [{ productName: a.name, companyName: 'Billing Company', packing: a.packing, quantity: 3, mrp: '0.10', lineTotal: '0.30' }],
    totalQuantity: '3', totalAmount: '0.30',
  });
  for (const query of [
    'status=BILLED&externalBillNumber=pc-042',
    'search=PC-042&billedFrom=2000-01-01T00:00:00Z&billedTo=2099-01-01T00:00:00Z',
  ]) {
    await get('?' + query).expect(200).expect(({ body }) => expect(body.data).toMatchObject([{ id }]));
  }
  expect(await movements()).toEqual(beforeMovements);
  expect(await inventory()).toEqual(before);
  expect(await stock(a.id)).toBe(7);
});

it('flags bill-relevant edits and cancellation, and audits an explicit acknowledgement', async () => {
  const { customer, a } = await seed('Bill Review');
  const result = await post('', payload(customer.id, [item(a.id, 2, '0.10')])).expect(201);
  const id = result.body.data.order.id;
  await billing(id, billingBody(1, 'BILLED', { externalBillNumber: 'EXTERNAL-7' })).expect(200);
  await edit(id, 2, { notes: 'internal clarification' }).expect(200)
    .expect(({ body }) => expect(body.data.order.billingReconciliationRequired).toBe(false));
  await edit(id, 3, { items: [item(a.id, 3)] }).expect(200)
    .expect(({ body }) => expect(body.data.order).toMatchObject({ status: 'BILLED', billingReconciliationRequired: true }));
  await get('?billingReconciliationRequired=true&customerId=' + customer.id).expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject([{ id }]));
  await post('/' + id + '/cancel', { ...cancelBody(4), cancellationReason: 'Business request' }).expect(200);
  await billing(id, billingBody(5, 'PENDING_BILLING')).expect(409).expect(code('ORDER_CANCELLED'));
  const before = await inventory();
  const beforeMovements = await movements();
  const ack = { ...cancelBody(5), reason: 'External reconciliation confirmed by user' };
  const acknowledged = await post('/' + id + '/billing-reconciliation/acknowledge', ack).expect(200);
  expect(acknowledged.body.data.order).toMatchObject({
    status: 'CANCELLED', revision: 6, externalBillNumber: 'EXTERNAL-7', billingReconciliationRequired: false,
  });
  await post('/' + id + '/billing-reconciliation/acknowledge', ack).expect(200, acknowledged.body);
  const [audit] = await db.select().from(schema.orderMutations).where(eq(schema.orderMutations.requestId, ack.mutationRequestId));
  expect(audit).toMatchObject({ actorId: userId, revision: 6, audit: { reason: ack.reason, billingReconciliationAcknowledged: true } });
  await get('/' + id + '/status-history').expect(200).expect(({ body }) => {
    expect(body.data[0]).toMatchObject({ newStatus: 'CANCELLED', reason: 'Business request', billingReference: { externalBillNumber: 'EXTERNAL-7' } });
  });
  expect(await inventory()).toEqual(before);
  expect(await movements()).toEqual(beforeMovements);
  expect(await stock(a.id)).toBe(10);
});

it.each(['edit', 'cancel'] as const)('serializes billing against concurrent %s', async (action) => {
  const { customer, a } = await seed('Billing Race ' + action);
  const created = await post('', payload(customer.id, [item(a.id, 2, '0.10')])).expect(201);
  const id = created.body.data.order.id;
  const results = await Promise.all([
    billing(id, billingBody(1, 'BILLED')),
    action === 'edit' ? edit(id, 1, { items: [item(a.id, 3)] }) : post('/' + id + '/cancel', cancelBody(1)),
  ]);
  expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
  const stored = await get('/' + id).expect(200);
  expect(stored.body.data.revision).toBe(2);
});

it('rolls back status, history and idempotency when the billing transaction fails', async () => {
  const { customer, a } = await seed('Billing Rollback');
  const result = await post('', payload(customer.id, [item(a.id, 2, '0.10')])).expect(201);
  const id = result.body.data.order.id;
  const before = await inventory();
  const request = billingBody(1, 'BILLED');
  await pg.exec(`
    create function reject_billing_fixture() returns trigger language plpgsql as $$
      begin raise exception 'fixture billing rollback'; end;
    $$;
    create trigger reject_billing_fixture before insert on order_mutations
      for each row when (new.kind = 'billingStatus') execute function reject_billing_fixture();
  `);
  try {
    await billing(id, request).expect(500);
    await get('/' + id).expect(200).expect(({ body }) => expect(body.data).toMatchObject({ status: 'PENDING_BILLING', revision: 1 }));
    await get('/' + id + '/status-history').expect(200).expect(({ body }) => expect(body.data).toEqual([]));
    expect(await inventory()).toEqual(before);
  } finally {
    await pg.exec('drop trigger reject_billing_fixture on order_mutations; drop function reject_billing_fixture();');
  }
  await billing(id, request).expect(200);
});


