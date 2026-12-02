import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import bcrypt from 'bcryptjs';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import * as schema from '../src/db/schema/index.js';
import { createAuthService } from '../src/modules/auth/service.js';
import { createImageMutations } from '../src/modules/product-images/image-mutations.js';
import { createProductImageStorage } from '../src/modules/product-images/imagekit.service.js';

const pg = new PGlite();
const db = drizzle({ client: pg, schema });
const origin = 'https://fixture.example';
const cdn = 'https://ik.imagekit.io/fixture';
const files = new Map<string, { fileId: string; filePath: string; size: number; url: string }>();
let uploads = 0;
let timeoutOnce = false;
let rejectOnce: number | undefined;
let failDelete = false;
let time = Date.now();
const storage = createProductImageStorage({ urlEndpoint: cdn, privateKey: 'private_fixture', timeoutMs: 1000 }, { scope: 'test', provider: {
  upload: async ({ folder, name, bytes }) => {
    uploads++;
    if (rejectOnce) {
      const status = rejectOnce;
      rejectOnce = undefined;
      throw { status };
    }
    const filePath = folder + '/' + name;
    const file = { fileId: randomBytes(12).toString('hex'), filePath, url: cdn + filePath, size: bytes.length };
    files.set(file.fileId, file);
    if (timeoutOnce) { timeoutOnce = false; throw { status: 504 }; }
    return file;
  },
  lookup: async (folder, name) => [...files.values()].filter(({ filePath }) => filePath === folder + '/' + name),
  get: async (id) => {
    const asset = files.get(id);
    if (!asset) throw { status: 404 };
    return asset;
  },
  delete: async (id) => { if (failDelete) throw { status: 503 }; files.delete(id); },
} });
const imageMutations = createImageMutations(() => db, storage, () => new Date(time));
const auth = createAuthService(() => db, 'isolated image test signing key over 32 characters');
const app = createApp(origin, { auth, imageMutations });

let companyId: string;
let one: string;
let two: string;
let webp: Buffer;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  const [company] = await db.insert(schema.companies).values({ name: 'Image fixture' }).returning();
  companyId = company.id;
  const password = 'fixture password';
  const passwordHash = await bcrypt.hash(password, 4);
  await db.insert(schema.users).values([{ username: 'image-one', passwordHash }, { username: 'image-two', passwordHash }]);
  const signin = (username: string) => request(app).post('/api/v1/auth/login').set('Origin', origin)
    .set('X-CSRF-Protection', '1').send({ username, password }).expect(200);
  one = (await signin('image-one')).body.data.accessToken;
  two = (await signin('image-two')).body.data.accessToken;
  webp = await sharp({ create: { width: 10, height: 8, channels: 3, background: '#446688' } }).webp().toBuffer();
}, 20_000);
afterAll(() => pg.close());

async function seed(imagePath: string | null = null) {
  const [row] = await db.insert(schema.products).values({
    companyId, name: randomUUID(), packing: 'Box', stockQuantity: 3, reportedClosing: 3, mrp: '12.50', imagePath,
  }).returning();
  return row.id;
}
const path = (id: string) => '/api/v1/products/' + id + '/image';
const send = (product: string, version: string, mutationRequestId = randomUUID(), actor = one) =>
  request(app).post(path(product)).set('Authorization', 'Bearer ' + actor).set('Origin', origin).set('X-CSRF-Protection', '1')
    .field('expectedImageVersion', version).field('mutationRequestId', mutationRequestId)
    .attach('image', webp, { filename: 'fixture.webp', contentType: 'image/webp' });
const remove = (product: string, version: string, mutationRequestId = randomUUID(), actor = one) =>
  request(app).delete(path(product)).set('Authorization', 'Bearer ' + actor).set('Origin', origin).set('X-CSRF-Protection', '1')
    .send({ expectedImageVersion: version, mutationRequestId });
const row = async (id: string) => (await db.select().from(schema.products).where(eq(schema.products.id, id)))[0];

it('authenticates both operations, limits multipart input, and rejects client provider metadata', async () => {
  const id = await seed();
  await request(app).post(path(id)).expect(401);
  await request(app).delete(path(id)).expect(401);
  await request(app).delete(path(id)).set('Authorization', 'Bearer ' + one).expect(403);
  await request(app).post(path(id)).set('Authorization', 'Bearer ' + one).set('Origin', origin).set('X-CSRF-Protection', '1')
    .field('expectedImageVersion', '0').field('mutationRequestId', randomUUID())
    .attach('image', Buffer.alloc(300001), { filename: 'large.webp', contentType: 'image/webp' }).expect(413);
  await request(app).delete(path(id)).set('Authorization', 'Bearer ' + one).set('Origin', origin).set('X-CSRF-Protection', '1')
    .send({ expectedImageVersion: '0', mutationRequestId: randomUUID(), imageFileId: 'external' }).expect(400);
});

it('adds, replaces and removes with no duplicate provider objects or inventory writes on replay', async () => {
  const id = await seed('legacy/item.png');
  const initialCalls = uploads;
  const mutation = randomUUID();
  const added = (await send(id, '0', mutation).expect(200)).body;
  const saved = await row(id);
  expect(added.data).toMatchObject({ id, imageUrl: saved.imageUrl, imagePath: null, imageVersion: '1' });
  expect(added.data).not.toHaveProperty('imageFileId');
  await send(id, '0', mutation).expect(200, added);
  await send(id, '1', mutation).expect(409);
  expect(uploads).toBe(initialCalls + 1);
  await send(id, '1', undefined, two).expect(200);
  expect(files.has(saved.imageFileId!)).toBe(false);
  const replacement = await row(id);
  const removal = randomUUID();
  const removed = (await remove(id, '2', removal).expect(200)).body;
  expect(removed.data).toMatchObject({ imageUrl: null, imageVersion: '3' });
  await remove(id, '2', removal).expect(200, removed);
  expect(files.has(replacement.imageFileId!)).toBe(false);
  const noOp = (await remove(id, '3').expect(200)).body.data;
  expect(noOp.previousInventoryRevision).toBe(noOp.inventoryRevision);
  expect(await row(id)).toMatchObject({ stockQuantity: 3, mrp: '12.50', imageVersion: 3n });
});

it('recovers a provider timeout by looking up the durable path, never by uploading again', async () => {
  const id = await seed();
  const mutation = randomUUID();
  const starts = uploads;
  timeoutOnce = true;
  await send(id, '0', mutation).expect(503).expect(({ body }) => expect(body.error.code).toBe('IMAGE_MUTATION_PENDING'));
  expect((await row(id)).imageVersion).toBe(0n);
  await remove(id, '0').expect(409).expect(({ body }) => expect(body.error.code).toBe('IMAGE_OPERATION_IN_PROGRESS'));
  await send(id, '0', mutation).expect(200);
  expect(uploads).toBe(starts + 1);
});

it('keeps the assigned image and customer revision on provider rejection and serializes duplicate requests', async () => {
  const id = await seed();
  const readVersion = async () => ({
    inventoryRevision: (await db.select().from(schema.inventoryState))[0].revision,
    customerRevision: (await db.select().from(schema.customerState))[0].revision,
  });
  const before = await readVersion();
  const initialCalls = uploads;
  const mutation = randomUUID();
  const duplicate = await Promise.all([send(id, '0', mutation), send(id, '0', mutation)]);
  expect(duplicate.some((response) => response.status === 200)).toBe(true);
  for (const response of duplicate) expect([200, 503]).toContain(response.status);
  await send(id, '0', mutation).expect(200);
  expect(uploads).toBe(initialCalls + 1);
  const assigned = await row(id);

  rejectOnce = 429;
  await send(id, '1').expect(503).expect(({ body }) => expect(body.error.code).toBe('IMAGE_STORAGE_RATE_LIMITED'));
  const rejected = randomUUID();
  rejectOnce = 422;
  await send(id, '1', rejected).expect(422).expect(({ body }) => expect(body.error.code).toBe('IMAGE_UPLOAD_REJECTED'));
  const uploadsAtRejection = uploads;
  await send(id, '1', rejected).expect(422);
  expect(uploads).toBe(uploadsAtRejection);
  expect(await row(id)).toMatchObject({ imageFileId: assigned.imageFileId, imageVersion: 1n });
  expect(files.has(assigned.imageFileId!)).toBe(true);
  const after = await readVersion();
  expect(after.customerRevision).toBe(before.customerRevision);
  expect(after.inventoryRevision).toBe(before.inventoryRevision + 1n);
});

it('keeps the winning image and safely cleans concurrent conflicts and failed old deletions', async () => {
  const id = await seed();
  const race = await Promise.all([send(id, '0'), send(id, '0', undefined, two)]);
  expect(race.map(({ status }) => status).sort()).toEqual([200, 409]);
  const previous = await row(id);
  failDelete = true;
  await send(id, '1').expect(200);
  const replacement = await row(id);
  expect(files.has(previous.imageFileId!)).toBe(true);
  failDelete = false;
  time += 61_000;
  await imageMutations.cleanup();
  expect(files.has(previous.imageFileId!)).toBe(false);
  expect(files.has(replacement.imageFileId!)).toBe(true);
  const final = await Promise.all([send(id, '2'), remove(id, '2', undefined, two)]);
  expect(final.map(({ status }) => status).sort()).toEqual([200, 409]);
  const remaining = await row(id);
  if (remaining.imageFileId) expect(files.has(remaining.imageFileId)).toBe(true);
});

it('preserves the old image when database assignment fails and cleans the unreferenced upload', async () => {
  const id = await seed('legacy/retained.png');
  const count = files.size;
  await pg.exec(`
    create function reject_fixture_image() returns trigger language plpgsql as $$
      begin raise exception 'fixture rollback'; end;
    $$;
    create trigger reject_fixture_image before update of image_url on products for each row execute function reject_fixture_image();
  `);
  try {
    await send(id, '0').expect(500).expect(({ body }) => expect(body.error.code).toBe('IMAGE_ASSIGNMENT_FAILED'));
    expect((await row(id)).imagePath).toBe('legacy/retained.png');
    expect(files.size).toBe(count);
  } finally {
    await pg.exec('drop trigger reject_fixture_image on products; drop function reject_fixture_image();');
  }
});
