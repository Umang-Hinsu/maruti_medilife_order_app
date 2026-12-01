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
import { createImportStore } from '../src/modules/stock-imports/stock-import.confirmation.js';
import { createCatalogReader } from '../src/modules/stock-imports/stock-import.service.js';

const pg = new PGlite();
const db = drizzle(pg, { schema });
const origin = 'https://frontend.example';
const auth = createAuthService(() => db, 'isolated test signing key with adequate length');
let clock = () => new Date();
const app = createApp(origin, {
  auth, readCatalog: createCatalogReader(() => db), importStore: createImportStore(() => db, () => clock()),
});
const base = '/api/v1/stock-imports';
let token: string;
let actorId: string;
const get = (path = '') => request(app).get(base + path).set('Authorization', `Bearer ${token}`);
const workbook = (groups: Array<{ name: string; rows: Array<[string, number, number]> }>) => {
  const rows: unknown[][] = [[], [], [], [], [], [], [], ['Product', 'Packing', 'Closing', 'MRP']];
  let grand = 0;
  for (const { name, rows: group } of groups) {
    rows.push([name]);
    let subtotal = 0;
    for (const [name, stock, mrp] of group) {
      rows.push([name, 'Box', stock, mrp]);
      subtotal += stock;
    }
    rows.push([null, 'Total', subtotal]);
    grand += subtotal;
  }
  rows.push([null, 'Total', grand]);
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet(rows), 'Sheet1');
  return write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer;
};
const original = workbook([
  { name: 'Company A', rows: [['Retained', 5, 1], ['Missing Item', 0, 2]] },
  { name: 'Company B', rows: [['Returning', 2, 3]] },
]);
const second = workbook([
  { name: ' COMPANY  A ', rows: [['retained', 0, 4], ['New Item', 2, 1]] },
  { name: 'Company C', rows: [['New Company Item', 1, 1]] },
]);
const third = workbook([
  { name: 'Company A', rows: [['Retained', 0, 4], ['New Item', 2, 1]] },
  { name: 'company b', rows: [['returning', 1, 3]] },
  { name: 'Company C', rows: [['New Company Item', 1, 1]] },
]);
const send = (file: Buffer, revision: string, id = randomUUID(), checksum = createHash('sha256').update(file).digest('hex')) =>
  request(app).post(base + '/confirm').set('Authorization', `Bearer ${token}`)
    .field('fileChecksum', checksum).field('expectedInventoryRevision', revision).field('importRequestId', id)
    .attach('file', file, 'ProductLedger.XLS');

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  const password = 'fixture password';
  const [actor] = await db.insert(schema.users).values({
    username: 'fixture-user', passwordHash: await bcrypt.hash(password, 4),
  }).returning();
  actorId = actor.id;
  const result = await request(app).post('/api/v1/auth/login').set('Origin', origin)
    .set('X-CSRF-Protection', '1').send({ username: actor.username, password }).expect(200);
  token = result.body.data.accessToken;
}, 20_000);
afterAll(() => pg.close());

const snapshot = async () => ({
  products: await db.select().from(schema.products).orderBy(schema.products.id),
  companies: await db.select().from(schema.companies).orderBy(schema.companies.id),
  imports: await db.select().from(schema.stockImports).orderBy(schema.stockImports.id),
  movements: await db.select().from(schema.stockMovements).orderBy(schema.stockMovements.id),
  revision: await db.select().from(schema.inventoryState),
  orders: await db.select().from(schema.orders),
  items: await db.select().from(schema.orderItems),
});

it('confirms an empty inventory, preserves historical data, and handles missing and returning records', async () => {
  await request(app).post(base + '/confirm').attach('file', original, 'ProductLedger.XLS').expect(401);
  await request(app).get(base).expect(401);
  const preview = await request(app).post(base + '/preview').set('Authorization', `Bearer ${token}`)
    .attach('file', original, 'ProductLedger.XLS').expect(200);
  const first = await send(original, preview.body.data.inventoryRevision, randomUUID(), preview.body.data.fileChecksum).expect(200);
  expect(first.body.data).toMatchObject({
    inventoryRevision: '1', baseRevision: '0', actorId, username: 'fixture-user',
    counts: { newCompanies: 2, newProducts: 3, stockMovements: 2 },
  });
  const originalState = await snapshot();
  const retained = originalState.products.find(({ name }) => name === 'Retained')!;
  const zero = originalState.products.find(({ name }) => name === 'Missing Item')!;
  const returningCompany = originalState.companies.find(({ name }) => name === 'Company B')!;
  const returningProduct = originalState.products.find(({ name }) => name === 'Returning')!;
  expect(zero.stockQuantity).toBe(0);
  expect(zero).toMatchObject({ imagePath: null, imageUrl: null, imageFileId: null, imageVersion: 0n, imageUpdatedAt: null });
  await db.update(schema.products).set({ imagePath: 'catalog/legacy.png' }).where(eq(schema.products.id, zero.id));
  const managed = (id: string, imageFileId: string) => ({
    imageUrl: `https://ik.imagekit.io/fixture/maruti-medilife/products/${id}/${randomUUID()}.webp`, imageFileId,
    imageVersion: 7n, imageUpdatedAt: new Date('2026-12-01T03:00:00Z'),
  });
  const retainedImage = managed(retained.id, 'abcdef0123456789abcdef01');
  const returningImage = managed(returningProduct.id, 'abcdef0123456789abcdef02');
  await db.update(schema.products).set(retainedImage).where(eq(schema.products.id, retained.id));
  await db.update(schema.products).set(returningImage).where(eq(schema.products.id, returningProduct.id));
  const [customer] = await db.insert(schema.customers).values({ name: 'Fixture customer' }).returning();
  const [order] = await db.insert(schema.orders).values({
    customerId: customer.id, createdBy: actorId, status: 'PENDING_BILLING', idempotencyKey: 'fixture-order',
  }).returning();
  const [item] = await db.insert(schema.orderItems).values({
    orderId: order.id, productId: returningProduct.id, quantity: 1, productNameSnapshot: returningProduct.name,
    packingSnapshot: returningProduct.packing, companyNameSnapshot: returningCompany.name, mrpSnapshot: returningProduct.mrp,
  }).returning();

  const next = await send(second, '1').expect(200);
  expect(next.body.data).toMatchObject({
    inventoryRevision: '2', counts: {
      newCompanies: 1, missingCompanies: 1, newProducts: 2, missingProducts: 2, changedStock: 1, changedMrp: 1,
    },
  });
  const changed = await snapshot();
  expect(changed.products.find(({ id }) => id === retained.id)).toMatchObject({
    stockQuantity: 0, reportedClosing: 0, mrp: '4.00', ...retainedImage,
  });
  expect(changed.companies.find(({ id }) => id === returningCompany.id)?.active).toBe(false);
  expect(changed.products.find(({ id }) => id === returningProduct.id)).toMatchObject({ active: false, ...returningImage });
  expect(changed.products.find(({ id }) => id === zero.id)).toMatchObject({ active: false, imagePath: 'catalog/legacy.png' });
  expect(changed.movements).toEqual(expect.arrayContaining([expect.objectContaining({
    productId: retained.id, quantityDelta: -5, importId: next.body.data.id,
  })]));
  expect(changed.orders).toEqual([order]);
  expect(changed.items).toEqual([item]);

  const back = await send(third, '2').expect(200);
  expect(back.body.data).toMatchObject({ inventoryRevision: '3', counts: { reactivatedCompanies: 1, reactivatedProducts: 1 } });
  const restored = await snapshot();
  expect(restored.companies.find(({ id }) => id === returningCompany.id)?.active).toBe(true);
  expect(restored.products.find(({ id }) => id === returningProduct.id)).toMatchObject({ active: true, stockQuantity: 1, ...returningImage });
  expect(restored.orders).toEqual([order]);
  expect(restored.items).toEqual([item]);
});

it('rejects an invalid upload, checksum mismatch and stale revision without changing inventory', async () => {
  const before = await snapshot();
  await send(Buffer.from('invalid'), '3').expect(422);
  await send(original, '3', randomUUID(), 'a'.repeat(64)).expect(409)
    .expect(({ body }) => expect(body.error.code).toBe('CHECKSUM_MISMATCH'));
  await send(original, '2').expect(409)
    .expect(({ body }) => expect(body.error.code).toBe('STALE_INVENTORY_REVISION'));
  await send(original, 'not-a-number').expect(400);
  expect(await snapshot()).toEqual(before);
});

it('rolls back catalog changes and the import record when a movement write fails', async () => {
  const before = await snapshot();
  await pg.exec(`
    create function test_reject_movement() returns trigger language plpgsql as $$
      begin raise exception 'fixture rollback'; end;
    $$;
    create trigger test_reject_movement before insert on stock_movements
      for each row execute function test_reject_movement();
  `);
  try {
    await send(original, '3').expect(500);
    expect(await snapshot()).toEqual(before);
  } finally {
    await pg.exec('drop trigger test_reject_movement on stock_movements; drop function test_reject_movement();');
  }
});

it('serializes competing requests, replays identical IDs and rejects payload conflicts', async () => {
  const ids = [randomUUID(), randomUUID()];
  const responses = await Promise.all(ids.map((id) => send(original, '3', id)));
  expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
  const winner = responses.findIndex(({ status }) => status === 200);
  expect(responses[winner].body.data.inventoryRevision).toBe('4');
  const before = await snapshot();
  const duplicates = await Promise.all([send(original, '3', ids[winner]), send(original, '3', ids[winner])]);
  for (const response of duplicates) {
    expect(response.status).toBe(200);
    expect(response.body).toEqual(responses[winner].body);
  }
  await send(second, '3', ids[winner]).expect(409)
    .expect(({ body }) => expect(body.error.code).toBe('IMPORT_REQUEST_CONFLICT'));
  expect(await snapshot()).toEqual(before);
});

it('records identical snapshots under new request IDs without changing the revision and returns paginated history', async () => {
  const day = Math.floor(Date.now() / 86_400_000) * 86_400_000;
  clock = () => new Date(day + 86_400_000);
  const first = await send(original, '4').expect(200);
  clock = () => new Date(day + 2 * 86_400_000);
  const later = await send(original, '4').expect(200);
  expect(first.body.data).toMatchObject({ inventoryRevision: '4', counts: { unchangedProducts: 3, stockMovements: 0 } });
  expect(later.body.data.id).not.toBe(first.body.data.id);
  expect(later.body.data.fileChecksum).toBe(first.body.data.fileChecksum);
  expect(Date.parse(later.body.data.importedAt) - Date.parse(first.body.data.importedAt)).toBe(86_400_000);
  expect(later.body.data.inventoryRevision).toBe('4');
  const history = await get('?page=1&limit=2').expect(200);
  expect(history.body.pagination).toEqual({ page: 1, limit: 2, hasMore: true });
  expect(history.body.data.map(({ id }: { id: string }) => id).sort()).toEqual([first.body.data.id, later.body.data.id].sort());
  const detail = await get('/' + first.body.data.id).expect(200);
  expect(detail.body).toEqual(first.body);
  await get('/' + randomUUID()).expect(404);
  await get('?limit=101').expect(400);
});

