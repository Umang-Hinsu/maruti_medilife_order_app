import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import * as schema from '../src/db/schema/index.js';
import { createAuthService } from '../src/modules/auth/service.js';

const pg = new PGlite();
const db = drizzle(pg, { schema });
const origin = 'https://frontend.example';
const password = 'test fixture password';
const clock = () => new Date('2026-11-27T12:00:00Z');
let now = clock();
let id: string;
const service = createAuthService(() => db, 'unit-test signing key with sufficient length', () => now);
const app = createApp(origin, { auth: service, secureCookies: true });
const post = (path: string) => request(app).post(`/api/v1/auth/${path}`)
  .set('Origin', origin).set('X-CSRF-Protection', '1');
const me = (token?: string) => request(app).get('/api/v1/auth/me')
  .set('Authorization', token ? `Bearer ${token}` : '');
const cookie = (response: { headers: Record<string, unknown> }) => {
  const cookies = response.headers['set-cookie'] as string[];
  return cookies[0].split(';')[0];
};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  const passwordHash = await bcrypt.hash(password, 4);
  const [user] = await db.insert(schema.users).values([
    { username: 'active-user', passwordHash },
    { username: 'inactive-user', passwordHash, active: false },
  ]).returning();
  id = user.id;
}, 20_000);

afterAll(() => pg.close());

describe('authentication API', () => {
  it('returns a JWT, sets a protected refresh cookie and exposes only safe user fields', async () => {
    const response = await post('login').send({ username: 'active-user', password }).expect(200);
    expect(response.body.data).toEqual({
      accessToken: expect.any(String), expiresIn: 900, user: { id, username: 'active-user' },
    });
    expect(response.headers['set-cookie'][0]).toMatch(/^__Host-maruti-refresh=.*; Path=\/;.*HttpOnly; Secure; Partitioned; SameSite=None$/);
    await me(response.body.data.accessToken).expect(200, { data: { id, username: 'active-user' } });
    const [session] = await db.select().from(schema.authSessions).where(eq(schema.authSessions.userId, id));
    expect(session.refreshHash).toMatch(/^[0-9a-f]{64}$/);
    expect(cookie(response)).not.toContain(session.refreshHash);
  });

  it('rejects incorrect credentials, unknown accounts and inactive accounts uniformly', async () => {
    const invalid = { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password' } };
    await post('login').send({ username: 'active-user', password: 'incorrect' }).expect(401, invalid);
    await post('login').send({ username: 'missing-user', password }).expect(401, invalid);
    await post('login').send({ username: 'inactive-user', password }).expect(401, invalid);
    await post('login').send({ username: 'active-user', password: 'é'.repeat(37) }).expect(400);
    await me().expect(401);
    await me('invalid').expect(401);
  });

  it('rejects wrong origins and missing CSRF headers on cookie mutations', async () => {
    await post('login').set('Origin', 'https://other.example').send({ username: 'active-user', password }).expect(403);
    await request(app).post('/api/v1/auth/refresh').set('Origin', origin).expect(403);
    await post('logout').set('Origin', 'null').expect(403);
  });

  it('expires JWTs, rotates refresh tokens atomically and revokes the session on logout', async () => {
    const response = await post('login').send({ username: 'active-user', password }).expect(200);
    now = new Date(clock().getTime() + 901_000);
    try {
      await me(response.body.data.accessToken).expect(401);
      const oldCookie = cookie(response);
      const rotations = await Promise.all([
        post('refresh').set('Cookie', oldCookie),
        post('refresh').set('Cookie', oldCookie),
      ]);
      expect(rotations.map((result) => result.status).sort()).toEqual([200, 401]);
      const rotated = rotations.find((result) => result.status === 200)!;
      const newCookie = cookie(rotated);
      expect(newCookie).not.toEqual(oldCookie);
      await post('refresh').set('Cookie', oldCookie).expect(401);
      await me(rotated.body.data.accessToken).expect(200);
      await post('logout').set('Cookie', newCookie).expect(204);
      await me(rotated.body.data.accessToken).expect(401);
      await post('refresh').set('Cookie', newCookie).expect(401);
    } finally {
      now = clock();
    }
  });

  it('rejects existing credentials when a user becomes inactive or the refresh session expires', async () => {
    const response = await post('login').send({ username: 'active-user', password }).expect(200);
    try {
      await db.update(schema.users).set({ active: false }).where(eq(schema.users.id, id));
      await me(response.body.data.accessToken).expect(401);
      await post('refresh').set('Cookie', cookie(response)).expect(401);
      await db.update(schema.users).set({ active: true }).where(eq(schema.users.id, id));
      now = new Date(clock().getTime() + 7 * 86_400_000);
      await post('refresh').set('Cookie', cookie(response)).expect(401);
    } finally {
      now = clock();
      await db.update(schema.users).set({ active: true }).where(eq(schema.users.id, id));
    }
  });

  it('persists the login limit across app instances and resets the window', async () => {
    await db.delete(schema.authLoginLimits);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await post('login').send({ username: 'active-user', password: 'incorrect' }).expect(401);
    }
    const restarted = createApp(origin, { auth: service, secureCookies: true });
    const login = () => request(restarted).post('/api/v1/auth/login')
      .set('Origin', origin).set('X-CSRF-Protection', '1').send({ username: 'active-user', password });
    await login().expect('Retry-After', '900').expect(429);
    now = new Date(clock().getTime() + 900_000);
    try {
      await login().expect(200);
    } finally {
      now = clock();
    }
  });
});

it('preserves an existing user record when removing the role column', async () => {
  const previousDatabase = new PGlite();
  try {
    const initial = await readFile(new URL('../drizzle/0000_initial_schema.sql', import.meta.url), 'utf8');
    const auth = await readFile(new URL('../drizzle/0001_authentication.sql', import.meta.url), 'utf8');
    await previousDatabase.exec(initial);
    await previousDatabase.query(
      'insert into public.users (username, password_hash, role, active) values ($1, $2, $3, false)',
      ['legacy-user', 'fixture-hash', 'legacy-role'],
    );
    const projection = 'select id, username, password_hash, active, created_at, updated_at from public.users';
    const before = await previousDatabase.query(projection);
    await previousDatabase.exec(auth);
    expect((await previousDatabase.query(projection)).rows).toEqual(before.rows);
  } finally {
    await previousDatabase.close();
  }
});
