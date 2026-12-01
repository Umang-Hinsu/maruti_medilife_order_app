import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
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
import { createImportStore } from '../src/modules/stock-imports/stock-import.confirmation.js';

const pg = new PGlite();
const db = drizzle(pg, { schema });
const origin = 'https://frontend.example';
const auth = createAuthService(() => db, 'catalog-test signing secret over 32 characters');
const app = createApp(origin, { auth, catalog: createCatalogStore(() => db), importStore: createImportStore(() => db) });
const root = '/api/v1';
const workbookFile = new URL('../../docs/ProductLedger.XLS', import.meta.url);
let token: string;
let companyId: string;
let inactiveCompanyId: string;
let firstId: string;
let secondId: string;
let disabledId: string;
let hiddenParentId: string;
const get = (path: string) => request(app).get(root + path).set('Authorization', `Bearer ${token}`);
const image = (id: string, imagePath: unknown) => request(app).patch(root + `/products/${id}/image`)
  .set('Authorization', `Bearer ${token}`).send({ imagePath });
const confirm = (file: Buffer, revision: string) => request(app).post(root + '/stock-imports/confirm')
  .set('Authorization', `Bearer ${token}`).field('fileChecksum', createHash('sha256').update(file).digest('hex'))
  .field('expectedInventoryRevision', revision).field('importRequestId', randomUUID()).attach('file', file, 'ProductLedger.XLS');

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  const password = 'catalog testing password';
  await db.insert(schema.users).values({ username: 'fixture-user', passwordHash: await bcrypt.hash(password, 4) });
  const login = await request(app).post(root + '/auth/login').set('Origin', origin).set('X-CSRF-Protection', '1')
    .send({ username: 'fixture-user', password }).expect(200);
  token = login.body.data.accessToken;
}, 20_000);
afterAll(() => pg.close());

it('requires authentication and supports a conditional empty snapshot', async () => {
  for (const path of ['/companies', '/products', '/inventory/version', '/inventory/snapshot']) {
    await request(app).get(root + path).expect(401);
  }
  await request(app).patch(root + '/products/' + randomUUID() + '/image').send({ imagePath: null }).expect(401);
  const response = await get('/inventory/snapshot').set('Origin', origin).expect(200)
    .expect('Access-Control-Expose-Headers', 'ETag').expect('Cache-Control', 'private, no-store');
  expect(response.body.data).toMatchObject({ inventoryRevision: '0', companies: [], products: [] });
  expect(response.headers.etag).toBe('W/"inventory-v3-0"');
  await get('/inventory/snapshot').set('If-None-Match', `"old", ${response.headers.etag}`).expect(304)
    .expect('ETag', response.headers.etag).expect('Cache-Control', 'private, no-store');
  await request(app).get(root + '/inventory/snapshot').set('If-None-Match', response.headers.etag).expect(401);
});

it('lists companies alphabetically with active product counts and retrieves inactive companies explicitly', async () => {
  const [zeta, inactive, alpha] = await db.insert(schema.companies).values([
    { name: 'Zeta' }, { name: 'Inactive', active: false }, { name: 'alpha' },
  ]).returning();
  companyId = alpha.id;
  inactiveCompanyId = inactive.id;
  const [first, second, disabled, hiddenParent] = await db.insert(schema.products).values([
    { companyId, name: 'apple', packing: '10 ML', stockQuantity: 0, reportedClosing: 0, mrp: '3.50' },
    { companyId, name: 'Zinc', packing: 'BOX', stockQuantity: 5, reportedClosing: 5, mrp: '9.00' },
    { companyId, name: 'Disabled', packing: 'BOX', stockQuantity: 1, reportedClosing: 1, mrp: '1.00', active: false },
    { companyId: inactive.id, name: 'Hidden Parent', packing: 'BOX', stockQuantity: 1, reportedClosing: 1, mrp: '1.00' },
    { companyId: zeta.id, name: 'Berry', packing: 'Bag', stockQuantity: 1, reportedClosing: 1, mrp: '1.00' },
  ]).returning();
  firstId = first.id; secondId = second.id; disabledId = disabled.id; hiddenParentId = hiddenParent.id;
  const list = await get('/companies').expect(200);
  expect(list.body.data.map(({ name, activeProductCount }: { name: string; activeProductCount: number }) => [name, activeProductCount]))
    .toEqual([['alpha', 2], ['Zeta', 1]]);
  await get('/companies/' + companyId).expect(200, { data: { id: companyId, name: 'alpha', active: true, activeProductCount: 2 } });
  await get('/companies/' + inactiveCompanyId).expect(404);
  await get('/companies/' + inactiveCompanyId + '?active=all').expect(200);
  await get('/companies?active=false').expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject([{ id: inactiveCompanyId, activeProductCount: 0 }]));
  await get('/companies/invalid').expect(400);
  await get('/companies/' + randomUUID()).expect(404);
});

it('filters products by literal case-insensitive name, packing, company, stock and lifecycle', async () => {
  const list = await get('/products?limit=2').expect(200);
  expect(list.body.pagination).toEqual({ page: 1, limit: 2, hasMore: true });
  expect(list.body.data.map(({ name }: { name: string }) => name)).toEqual(['apple', 'Berry']);
  await get('/products?page=2&limit=2').expect(200)
    .expect(({ body }) => expect(body.data.map(({ name }: { name: string }) => name)).toEqual(['Zinc']));
  await get('/products?search=APP&packing=ml&stock=out-of-stock&companyId=' + companyId).expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject([{ id: firstId, companyId, companyName: 'alpha', stockQuantity: 0, mrp: '3.50' }]));
  await get('/products?stock=in-stock&companyId=' + companyId).expect(200)
    .expect(({ body }) => expect(body.data.map(({ id }: { id: string }) => id)).toEqual([secondId]));
  await get('/products?active=false').expect(200)
    .expect(({ body }) => expect(body.data.map(({ id }: { id: string }) => id)).toEqual([disabledId, hiddenParentId]));
  await get('/products?search=%25').expect(200)
    .expect(({ body }) => expect(body.data).toEqual([]));
  await get('/products/' + firstId).expect(200);
  await get('/products/' + disabledId).expect(404);
  await get('/products/' + hiddenParentId + '?active=all').expect(200);
  await get('/products/invalid').expect(400);
  await get('/products/' + randomUUID()).expect(404);
  await get('/products?companyId=bad&limit=101').expect(400);
});

it('validates images, serializes changes and returns snapshots consistent with their revision', async () => {
  for (const bad of ['https://example.com/image.png', '//example.com/path', '../a', 'a/../b', 'a/%2e%2e/b', 'a\\b', 'a?b', 'x'.repeat(513),
    'maruti-medilife/products/example.webp', '/fixture/maruti-medilife-test/products/example.webp']) {
    await image(firstId, bad).expect(400);
  }
  await image(randomUUID(), 'assets/missing.png').expect(404);
  const [left, right, snapshot] = await Promise.all([
    image(firstId, 'assets/apple.png'), image(secondId, '/assets/zinc.png'), get('/inventory/snapshot'),
  ]);
  expect([left.status, right.status, snapshot.status]).toEqual([200, 200, 200]);
  expect([left.body.data.inventoryRevision, right.body.data.inventoryRevision].sort()).toEqual(['1', '2']);
  const snap = snapshot.body.data;
  expect(snap.products.find(({ id }: { id: string }) => id === firstId).imagePath)
    .toBe(Number(snap.inventoryRevision) >= Number(left.body.data.inventoryRevision) ? 'assets/apple.png' : null);
  expect(snap.products.find(({ id }: { id: string }) => id === secondId).imagePath)
    .toBe(Number(snap.inventoryRevision) >= Number(right.body.data.inventoryRevision) ? '/assets/zinc.png' : null);
  await image(firstId, 'assets/apple.png').expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject({ inventoryRevision: '2', imageVersion: '1' }));
  await image(secondId, null).expect(200)
    .expect(({ body }) => expect(body.data).toMatchObject({ imagePath: null, inventoryRevision: '3', imageVersion: '2' }));
  const version = await get('/inventory/version').expect(200);
  const updated = await get('/inventory/snapshot').set('If-None-Match', 'W/"inventory-v1-0"').expect(200);
  expect(updated.body.data).toMatchObject({ inventoryRevision: '3', snapshotAt: version.body.data.updatedAt });
  expect(updated.body.data.products).toHaveLength(3);
  await get('/inventory/snapshot').set('If-None-Match', updated.headers.etag.replace('W/', '')).expect(304);
});

it('preserves the image path when Excel import advances the same inventory revision', async () => {
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet([
    [], [], [], [], [], [], [], ['Product', 'Packing', 'Closing', 'MRP'],
    ['alpha'], ['apple', '10 ML', 7, 4], [null, 'Total', 7], [null, 'Total', 7],
  ]), 'Sheet1');
  const file = write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer;
  await confirm(file, '3').expect(200);
  const snapshot = await get('/inventory/snapshot').expect(200);
  expect(snapshot.body.data).toMatchObject({ inventoryRevision: '4',
    products: [{ id: firstId, stockQuantity: 7, mrp: '4.00', imagePath: 'assets/apple.png' }] });
});

it('serializes import confirmation with a competing image update', async () => {
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet([
    [], [], [], [], [], [], [], ['Product', 'Packing', 'Closing', 'MRP'],
    ['alpha'], ['apple', '10 ML', 8, 4], [null, 'Total', 8], [null, 'Total', 8],
  ]), 'Sheet1');
  const file = write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer;
  const [changedImage, imported] = await Promise.all([image(firstId, 'assets/replaced.png'), confirm(file, '4')]);
  expect(changedImage.status).toBe(200);
  if (imported.status === 409) {
    expect(imported.body.error.code).toBe('STALE_INVENTORY_REVISION');
    await confirm(file, changedImage.body.data.inventoryRevision).expect(200);
  } else {
    expect(imported.status).toBe(200);
    expect(imported.body.data.inventoryRevision).toBe('5');
  }
  await get('/inventory/snapshot').expect(200).expect(({ body }) => {
    expect(body.data).toMatchObject({ inventoryRevision: '6',
      products: [{ id: firstId, stockQuantity: 8, imagePath: 'assets/replaced.png' }] });
  });
});

it.skipIf(!existsSync(workbookFile))('serves the actual workbook catalog below the Vercel response cap', async () => {
  const imported = await confirm(readFileSync(workbookFile), '6').expect(200);
  const result = await get('/inventory/snapshot').expect(200);
  expect(result.body.data.products).toHaveLength(imported.body.data.counts.totalProducts);
  const bytes = Buffer.byteLength(result.text);
  expect(bytes).toBeLessThan(4_000_000);
  console.info('Phase 12 real inventory snapshot bytes', bytes);
});


it('serializes managed metadata without exposing provider IDs and protects it from the legacy endpoint', async () => {
  const [company] = await db.insert(schema.companies).values({ name: 'Isolated image fixture' }).returning();
  const id = randomUUID();
  const route = '/products/' + id;
  const imageUrl = `https://ik.imagekit.io/fixture/maruti-medilife/products/${id}/${randomUUID()}.webp`;
  await db.insert(schema.products).values({
    id, companyId: company.id, name: 'Managed image fixture', packing: 'Box', reportedClosing: 4, stockQuantity: 4, mrp: '2.50',
    imageUrl, imageFileId: 'abcdef0123456789abcdef01',
    imageVersion: 3n, imageUpdatedAt: new Date('2026-12-01T05:00:00Z'),
  });
  const detail = await get(route).expect(200);
  expect(detail.body.data).toMatchObject({ imagePath: null, imageUrl, imageVersion: '3', imageUpdatedAt: '2026-12-01T05:00:00.000Z' });
  expect(detail.body.data).not.toHaveProperty('imageFileId');
  const snapshot = await get('/inventory/snapshot').expect(200);
  const row = snapshot.body.data.products.find((product: { id: string }) => product.id === id);
  expect(row).toMatchObject({ imagePath: null, imageUrl, imageVersion: '3' });
  expect(row).not.toHaveProperty('imageFileId');
  const before = await get('/inventory/version').expect(200);
  await image(id, null).expect(409)
    .expect(({ body }) => expect(body.error.code).toBe('MANAGED_IMAGE_REQUIRES_IMAGE_WORKFLOW'));
  await image(id, 'legacy/replacement.png').expect(409);
  await request(app).patch(root + route + '/image').set('Authorization', `Bearer ${token}`)
    .send({ imagePath: null, imageFileId: 'abcdef0123456789abcdef02', imageUrl }).expect(400);
  await request(app).post(root + route + '/image').set('Authorization', `Bearer ${token}`).expect(403);
  await request(app).delete(root + route + '/image').set('Authorization', `Bearer ${token}`).expect(403);
  await get('/inventory/version').expect(200, before.body);
});
