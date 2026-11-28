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
import { createDashboardStore } from '../src/modules/dashboard/dashboard.service.js';
import { createOrderStore } from '../src/modules/orders/order.service.js';

const pg = new PGlite();
const queries: string[] = [];
const db = drizzle(pg, { schema, logger: { logQuery(query) { queries.push(query); } } });
const origin = 'https://frontend.example';
const auth = createAuthService(() => db, 'dashboard disposable database signing secret');
const app = createApp(origin, { auth, orders: createOrderStore(() => db), dashboard: createDashboardStore(() => db) });
const summary = '/api/v1/dashboard/summary';
let tokens: string[];
let actors: string[];
let customerId: string;
let productId: string;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  const password = 'fixture password';
  const passwordHash = await bcrypt.hash(password, 4);
  const users = await db.insert(schema.users).values([
    { username: 'first-fixture', passwordHash }, { username: 'second-fixture', passwordHash },
  ]).returning();
  actors = users.map(({ id }) => id);
  tokens = [];
  for (const user of users) {
    const login = await request(app).post('/api/v1/auth/login').set('Origin', origin)
      .set('X-CSRF-Protection', '1').send({ username: user.username, password }).expect(200);
    tokens.push(login.body.data.accessToken);
  }
  const [customer] = await db.insert(schema.customers).values({ name: 'Fixture Customer' }).returning();
  customerId = customer.id;
  const [company] = await db.insert(schema.companies).values({ name: 'Fixture Company' }).returning();
  const [product] = await db.insert(schema.products).values({
    companyId: company.id, name: 'Fixture Product', packing: 'Box', mrp: '1.25', stockQuantity: 100, reportedClosing: 100,
  }).returning();
  productId = product.id;
}, 20_000);
afterAll(() => pg.close());

const get = (suffix = '', actor = 0) => request(app).get(summary + suffix).set('Authorization', 'Bearer ' + tokens[actor]);
const expected = (pendingBilling: number, billed: number) => ({ data: { totalBills: pendingBilling + billed, pendingBilling, billed } });
const create = (actor = 0) => request(app).post('/api/v1/orders').set('Authorization', 'Bearer ' + tokens[actor])
  .send({ mutationRequestId: randomUUID(), customerId, items: [{ productId, quantity: 3, expectedMrp: '1.25' }] });
const status = (id: string, expectedOrderRevision: number, targetStatus: string) =>
  request(app).patch(`/api/v1/orders/${id}/status`).set('Authorization', 'Bearer ' + tokens[0])
    .send({ mutationRequestId: randomUUID(), expectedOrderRevision, targetStatus });
const cancel = (id: string, expectedOrderRevision: number) =>
  request(app).post(`/api/v1/orders/${id}/cancel`).set('Authorization', 'Bearer ' + tokens[0])
    .send({ mutationRequestId: randomUUID(), expectedOrderRevision });

it('requires authentication and returns zero from exactly one aggregate query plus authentication', async () => {
  await request(app).get(summary).expect(401);
  const start = queries.length;
  await get().expect('Cache-Control', 'private, no-store').expect(200, expected(0, 0));
  const issued = queries.slice(start);
  expect(issued).toHaveLength(2);
  expect(issued[1]).toMatch(/count\(\*\).*filter.*from "orders"/i);
});

it('counts both users and follows actual edits, billing, reopening and cancellations', async () => {
  const first = (await create().expect(201)).body.data.order.id;
  await get().expect(200, expected(1, 0));
  const second = (await create(1).expect(201)).body.data.order.id;
  await get('', 1).expect(200, expected(2, 0));
  await status(first, 1, 'BILLED').expect(200);
  await get().expect(200, expected(1, 1));
  await request(app).patch('/api/v1/orders/' + first).set('Authorization', 'Bearer ' + tokens[0])
    .send({ mutationRequestId: randomUUID(), expectedOrderRevision: 2, items: [{ productId, quantity: 4 }] }).expect(200);
  await get().expect(200, expected(1, 1));
  await status(first, 3, 'PENDING_BILLING').expect(200);
  await get().expect(200, expected(2, 0));
  await cancel(first, 4).expect(200);
  await get().expect(200, expected(1, 0));
  await status(second, 1, 'BILLED').expect(200);
  await get().expect(200, expected(0, 1));
  await cancel(second, 2).expect(200);
  await get().expect(200, expected(0, 0));
});

it('filters on Kolkata calendar days using creation time with inclusive dates', async () => {
  const rows = [
    ['2026-02-10T18:29:59.999Z', 'PENDING_BILLING'],
    ['2026-02-10T18:30:00.000Z', 'PENDING_BILLING'],
    ['2026-02-11T18:29:59.999Z', 'BILLED'],
    ['2026-02-11T18:30:00.000Z', 'BILLED'],
    ['2026-02-11T12:00:00Z', 'CANCELLED'],
  ];
  await db.insert(schema.orders).values(rows.map(([createdAt, status], index) => ({
    customerId, createdBy: actors[index % 2], status, createdAt: new Date(createdAt),
    billedAt: new Date('2026-03-01T00:00:00Z'), idempotencyKey: randomUUID(),
  })));
  await get('?from=2026-02-11&to=2026-02-11').expect(200, expected(1, 1));
  await get('?to=2026-02-11').expect(200, expected(2, 1));
  for (const query of ['?from=2026-02-30', '?from=0000-01-01', '?from=2026-02-12&to=2026-02-11',
    '?from=2026-02-11T00:00:00Z', '?from=2026-02-11&from=2026-02-12']) {
    await get(query).expect(400).expect(({ body }) => expect(body.error.code).toBe('INVALID_DATE_RANGE'));
  }
});

it('returns a consistent aggregate during concurrent order changes', async () => {
  const id = (await create().expect(201)).body.data.order.id;
  const baseline = (await get().expect(200)).body.data;
  const [transition, ...readings] = await Promise.all([status(id, 1, 'BILLED'), get(), get(), get()]);
  expect(transition.status).toBe(200);
  for (const reading of readings) {
    expect(reading.status).toBe(200);
    const state = reading.body.data;
    expect(state.totalBills).toBe(state.pendingBilling + state.billed);
    expect(state.totalBills).toBe(baseline.totalBills);
    expect([baseline.pendingBilling, baseline.pendingBilling - 1]).toContain(state.pendingBilling);
  }
  await get().expect(200, expected(baseline.pendingBilling - 1, baseline.billed + 1));
});

