import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import * as schema from '../src/db/schema/index.js';
import { createAuthService } from '../src/modules/auth/service.js';
import { createCustomerStore } from '../src/modules/customers/customer.service.js';

const pg = new PGlite();
const db = drizzle(pg, { schema });
const origin = 'https://frontend.example';
const auth = createAuthService(() => db, 'fixture customer signing secret over 32 characters');
const app = createApp(origin, { auth, customers: createCustomerStore(() => db) });
const path = '/api/v1/customers';
let token: string;
let userId: string;
let customerId: string;
const get = (suffix = '') => request(app).get(path + suffix).set('Authorization', `Bearer ${token}`);
const post = (body: object) => request(app).post(path).set('Authorization', `Bearer ${token}`).send(body);
const patch = (suffix: string, body?: object) => request(app).patch(path + suffix)
  .set('Authorization', `Bearer ${token}`).send(body ?? {});
const remove = (id: string) => request(app).delete(path + '/' + id).set('Authorization', `Bearer ${token}`);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  const password = 'fixture password';
  const [user] = await db.insert(schema.users).values({ username: 'fixture-user', passwordHash: await bcrypt.hash(password, 4) }).returning();
  userId = user.id;
  const login = await request(app).post('/api/v1/auth/login').set('Origin', origin).set('X-CSRF-Protection', '1')
    .send({ username: user.username, password }).expect(200);
  token = login.body.data.accessToken;
}, 20_000);
afterAll(() => pg.close());

it('requires authentication and returns a compact empty list', async () => {
  const id = randomUUID();
  await request(app).get(path).expect(401);
  await request(app).get(path + '/' + id).expect(401);
  await request(app).post(path).send({ name: 'Unauthorized' }).expect(401);
  await request(app).patch(path + '/' + id).send({ name: 'Unauthorized' }).expect(401);
  await request(app).delete(path + '/' + id).expect(401);
  await request(app).patch(path + '/' + id + '/restore').expect(401);
  await get().expect('Cache-Control', 'private, no-store').expect(200, {
    data: [], pagination: { page: 1, limit: 25, hasMore: false },
  });
});

it('creates and normalizes customers before the first inventory import', async () => {
  expect(await db.select().from(schema.stockImports)).toEqual([]);
  expect(await db.select().from(schema.products)).toEqual([]);
  const response = await post({ name: '  Alpha   Medical  ', address: '  12 Test Road ' }).expect(201);
  customerId = response.body.data.id;
  expect(response.body).toMatchObject({
    data: { id: customerId, name: 'Alpha Medical', address: '12 Test Road', active: true,
      createdAt: expect.any(String), updatedAt: expect.any(String) },
    warnings: [],
  });
  await get('/' + customerId).expect(200, { data: response.body.data });
  const bare = await post({ name: ' Zebra Medical ' }).expect(201);
  expect(bare.body.data).toMatchObject({ name: 'Zebra Medical', address: null });
  expect(bare.body.data).not.toHaveProperty('mobile');
  const empty = await post({ name: 'Empty Address Store', address: '' }).expect(201);
  expect(empty.body.data.address).toBeNull();
  await remove(empty.body.data.id).expect(200);
});

it('validates customer details, UUIDs and list filters', async () => {
  for (const body of [{ name: '' }, { name: ' ' }, { name: 'Example', mobile: '123' }, { name: 'Example', mobile: '----' },
    { name: 'Example', mobile: '1111111111' }, { name: 'Example', gstin: '27AAPFU0939F1ZA' },
    { name: 'Example', active: false }]) {
    await post(body).expect(400).expect(({ body: error }) => {
      expect(error.error.details.length).toBeGreaterThan(0);
    });
  }
  await patch('/' + customerId, {}).expect(400);
  await get('/bad-id').expect(400);
  await patch('/bad-id/restore').expect(400);
  await get('/' + randomUUID()).expect(404);
  await remove(randomUUID()).expect(404);
  await get('?page=0&limit=101').expect(400);
});

it('searches by party name and paginates alphabetically', async () => {
  for (const search of ['ALPHA', 'PHA MED']) {
    await get('?search=' + encodeURIComponent(search)).expect(200).expect(({ body }) => {
      expect(body.data).toHaveLength(1);
      expect(body.data[0]).toMatchObject({ id: customerId });
      expect(body.data[0].address).toBe('12 Test Road');
      expect(body.data[0]).not.toHaveProperty('gstin');
    });
  }
  await get('?limit=1').expect(200).expect(({ body }) => {
    expect(body.data[0].name).toBe('Alpha Medical');
    expect(body.pagination.hasMore).toBe(true);
  });
  await get('?limit=1&page=2').expect(200).expect(({ body }) => {
    expect(body.data[0].name).toBe('Zebra Medical');
    expect(body.pagination.hasMore).toBe(false);
  });
});

it('reports possible duplicates and allows legitimate shared names', async () => {
  const duplicate = await post({ name: ' alpha medical ' }).expect(201);
  expect(duplicate.body.data.id).not.toBe(customerId);
  expect(duplicate.body.warnings).toMatchObject([{
    code: 'POSSIBLE_DUPLICATE_CUSTOMER', matches: [{ id: customerId, active: true, fields: ['name'] }],
  }]);
  await remove(duplicate.body.data.id).expect(200);
  const update = await patch('/' + customerId, { address: '  ' }).expect(200);
  expect(update.body.data).toMatchObject({ id: customerId, address: null });
  expect(update.body.warnings[0].matches).toMatchObject([{ id: duplicate.body.data.id, active: false }]);
});

it('soft-deletes and restores without changing historical orders or inventory revision', async () => {
  const [order] = await db.insert(schema.orders).values({
    customerId, createdBy: userId, status: 'PENDING_BILLING', idempotencyKey: 'fixture-order',
  }).returning();
  const priorRevision = await db.select().from(schema.inventoryState);
  await patch('/' + customerId, { name: 'Updated Medical', address: ' Pune ' }).expect(200);
  const removed = await remove(customerId).expect(200);
  expect(removed.body.data).toMatchObject({ id: customerId, name: 'Updated Medical', active: false, address: 'Pune' });
  await remove(customerId).expect(200, {
    ...removed.body, previousCustomerRevision: removed.body.customerRevision,
  });
  await get().expect(200).expect(({ body }) => expect(body.data.map(({ id }: { id: string }) => id)).not.toContain(customerId));
  await get('?active=false').expect(200).expect(({ body }) => {
    expect(body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: customerId, active: false })]));
  });
  await get('/' + customerId).expect(200, { data: removed.body.data });
  const restored = await patch('/' + customerId + '/restore').expect(200);
  expect(restored.body.data).toMatchObject({ id: customerId, active: true });
  await patch('/' + customerId + '/restore').expect(200, {
    ...restored.body, previousCustomerRevision: restored.body.customerRevision,
  });
  expect(await db.select().from(schema.orders)).toEqual([order]);
  expect(await db.select().from(schema.inventoryState)).toEqual(priorRevision);
});

it('preserves changes to separate fields when two users patch one customer concurrently', async () => {
  const password = 'fixture second password';
  await db.insert(schema.users).values({ username: 'fixture-second', passwordHash: await bcrypt.hash(password, 4) });
  const other = await request(app).post('/api/v1/auth/login').set('Origin', origin).set('X-CSRF-Protection', '1')
    .send({ username: 'fixture-second', password }).expect(200);
  const customer = await post({ name: 'Concurrent Customer' }).expect(201);
  const suffix = '/' + customer.body.data.id;
  const [name, address] = await Promise.all([
    patch(suffix, { name: 'Updated Concurrent Customer' }).expect(200),
    request(app).patch(path + suffix).set('Authorization', `Bearer ${other.body.data.accessToken}`)
      .send({ address: 'Fixture address' }).expect(200),
  ]);
  const revisions = [name.body, address.body].sort((left, right) =>
    Number(BigInt(left.customerRevision) - BigInt(right.customerRevision)));
  expect(revisions[1].previousCustomerRevision).toBe(revisions[0].customerRevision);
  await get(suffix).expect(200).expect(({ body }) => {
    expect(body.data).toMatchObject({ name: 'Updated Concurrent Customer', address: 'Fixture address' });
  });
});
