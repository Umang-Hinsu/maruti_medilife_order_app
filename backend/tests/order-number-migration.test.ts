import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

it('preserves legacy and existing sequential orders and never rewinds an allocated value', async () => {
  const pg = new PGlite();
  const migrations = readMigrationFiles({ migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  const sequenceMigrationIndex = 8;
  const migration = migrations[sequenceMigrationIndex];
  const migrate = (statements: string[]) => pg.transaction(async (tx) => {
    for (const statement of statements) await tx.exec(statement);
  });
  try {
    for (const { sql } of migrations.slice(0, sequenceMigrationIndex)) await migrate(sql);
    const { rows: [user] } = await pg.query<{ id: string }>("insert into users (username, password_hash) values ('fixture', 'unused') returning id");
    const { rows: [customer] } = await pg.query<{ id: string }>("insert into customers (name) values ('Fixture') returning id");
    const insert = async (orderNumber?: string) => {
      const { rows: [row] } = await pg.query<{ id: string; order_number: string }>(`
        insert into orders (created_by, customer_id, status, idempotency_key${orderNumber ? ', order_number' : ''})
        values ($1, $2, 'PENDING_BILLING', $3${orderNumber ? ', $4' : ''}) returning id, order_number
      `, [user.id, customer.id, randomUUID(), ...(orderNumber ? [orderNumber] : [])]);
      return row;
    };

    const historical = [await insert(), await insert('ORD-12345678901234567890123456789012'), await insert('ORD-999998')];
    expect(historical[0].order_number).toMatch(/^ORD-[0-9A-F]{32}$/);
    await migrate(migration.sql);
    expect((await pg.query('select id, order_number from orders order by order_number')).rows)
      .toEqual(expect.arrayContaining(historical));
    await expect(insert('ORD-999998')).rejects.toMatchObject({ code: '23505' });
    expect((await insert()).order_number).toBe('ORD-999999');
    expect((await insert()).order_number).toBe('ORD-1000000');
    await expect(pg.transaction(async (tx) => {
      await tx.exec("select nextval('public.order_number_seq')");
      throw new Error('rollback fixture');
    })).rejects.toThrow('rollback fixture');
    await migrate(migration.sql);
    expect((await insert()).order_number).toBe('ORD-1000002');
  } finally {
    await pg.close();
  }
}, 20_000);
