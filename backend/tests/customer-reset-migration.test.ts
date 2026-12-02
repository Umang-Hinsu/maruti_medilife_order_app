import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { PgDialect } from 'drizzle-orm/pg-core';
import { PgliteSession } from 'drizzle-orm/pglite';
import { expect, it } from 'vitest';
import { inspectBusinessReset, resetBusinessData } from '../local/business-reset.js';

it('preserves the six customer columns on upgrade and resets business data without reusing revisions', async () => {
  const pg = new PGlite();
  const migrationConfig = { migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) };
  const migrations = readMigrationFiles(migrationConfig);
  const dialect = new PgDialect();
  const session = new PgliteSession<Record<string, never>, Record<string, never>>(pg, dialect, undefined);
  const apply = (files: typeof migrations) => dialect.migrate(files, session, migrationConfig);
  const migrationJournal = async () => (await pg.query('select * from drizzle.__drizzle_migrations order by id')).rows;
  const columns = async () => (await pg.query<{ column_name: string }>(`
    select column_name, data_type, is_nullable, column_default
    from information_schema.columns where table_schema = 'public' and table_name = 'customers'
    order by column_name
  `)).rows;
  const customer = randomUUID();
  const user = randomUUID();
  try {
    await apply(migrations.slice(0, 11));
    const retained = new Set(['id', 'name', 'active', 'created_at', 'updated_at', 'address']);
    const expected = (await columns()).filter(({ column_name }) => retained.has(column_name));
    await pg.query("insert into users(id, username, password_hash) values ($1, 'fixture-user', 'fixture-hash')", [user]);
    await pg.query("insert into customers(id, name, address, mobile) values ($1, 'Fixture customer', 'Old address', '123')", [customer]);
    const insertOrder = () => pg.query<{ order_number: string }>(`
      insert into orders (created_by, customer_id, status, idempotency_key, customer_snapshot)
      values ($1, $2, 'PENDING_BILLING', $3, $4::jsonb) returning order_number
    `, [user, customer, randomUUID(), JSON.stringify({ name: 'Old name', address: 'Old address', mobile: '123', gstin: 'fixture' })]);
    expect((await insertOrder()).rows[0].order_number).toBe('ORD-000001');
    await pg.exec('update customer_state set revision = 14; update inventory_state set revision = 22');
    await apply(migrations.slice(11));
    const appliedMigrations = await migrationJournal();
    expect(appliedMigrations).toHaveLength(13);
    expect(await columns()).toEqual(expected);
    expect((await pg.query(`select indexname from pg_indexes where schemaname = 'public' and tablename='customers'
      order by indexname`)).rows).toEqual(['customers_active_name_id_idx', 'customers_name_id_idx', 'customers_pkey'].map(indexname => ({ indexname })));
    expect((await pg.query('select id, name, address from customers')).rows).toEqual([{ id: customer, name: 'Fixture customer', address: 'Old address' }]);
    expect((await pg.query('select customer_id, customer_snapshot from orders')).rows).toEqual([
      { customer_id: customer, customer_snapshot: { name: 'Old name', address: 'Old address' } },
    ]);
    await expect(pg.query('delete from customers where id = $1', [customer])).rejects.toMatchObject({ code: '23001' });
    await expect(pg.exec("insert into customers(name) values (' ')")).rejects.toMatchObject({ code: '23514' });
    expect((await pg.query('select revision::text from customer_state')).rows).toEqual([{ revision: '15' }]);

    const company = randomUUID();
    const product = randomUUID();
    await pg.query("insert into companies (id, name) values ($1, 'Fixture company')", [company]);
    await pg.query(`insert into products (id, company_id, name, packing, mrp, reported_closing, stock_quantity,
      image_url, image_file_id, image_version, image_updated_at)
      values ($1, $2, 'Fixture product', 'Box', 1, 0, 0, 'https://fixture.example/managed.webp', repeat('a', 24), 1, now())`, [product, company]);
    await pg.query(`insert into product_image_mutations (id, product_id, actor_id, payload_hash, status)
      values ($1, $2, $3, 'fixture', 'uploading')`, [randomUUID(), product, user]);
    await expect(pg.transaction((tx) => resetBusinessData((statement) => tx.query(statement), async () => {
      throw new Error('Unexpected manifest write');
    }))).rejects.toThrow('Resolve image operations');
    await pg.exec("update product_image_mutations set status = 'done'");

    await pg.exec(`
      insert into stock_imports (actor_id, file_name, sha256, status, base_revision, idempotency_key)
        select id, 'ProductLedger.XLS', repeat('a', 64), 'APPLIED', 22, 'fixture-import' from users;
      update products set last_seen_import_id = (select id from stock_imports);
      insert into order_items (order_id, product_id, quantity, product_name_snapshot,
        packing_snapshot, company_name_snapshot, mrp_snapshot, deduction_generation, deducted_quantity)
        select orders.id, products.id, 1, products.name, packing, 'Fixture company', mrp, 0, 1 from orders, products;
      insert into stock_movements (product_id, order_item_id, actor_id, quantity_delta, movement_type, operation_key)
        select product_id, order_items.id, created_by, -1, 'ORDER_CONFIRM', 'fixture-deduction'
        from order_items join orders on orders.id = order_items.order_id;
      insert into stock_movements (product_id, import_id, actor_id, quantity_delta, movement_type, operation_key)
        select products.id, stock_imports.id, actor_id, 1, 'IMPORT', 'fixture-stock' from products, stock_imports;
      insert into order_mutations (request_id, order_id, actor_id, revision, kind, payload_hash, result)
        select gen_random_uuid(), id, created_by, 1, 'CREATE', 'fixture', '{}' from orders;
      insert into order_status_history (order_id, previous_status, new_status, changed_by, billing_reference, order_revision)
        select id, 'PENDING_BILLING', 'BILLED', created_by, '{}', 2 from orders;
      insert into auth_sessions (user_id, refresh_hash, expires_at)
        select id, repeat('b', 64), now() + interval '1 hour' from users;
      insert into auth_login_limits (key, attempts, resets_at) values ('fixture-limit', 1, now());
    `);
    const inspect = () => inspectBusinessReset((statement) => pg.query(statement));
    const beforeReset = await inspect();
    await expect(pg.transaction(async (tx) => {
      // These were the first three deletes before the fix.
      await tx.query('delete from order_mutations');
      await tx.query('delete from order_status_history');
      await tx.query('delete from order_items');
    })).rejects.toMatchObject({
      code: '23001',
      table: 'stock_movements',
      constraint: 'stock_movements_order_item_product_fk',
    });
    expect(await inspect()).toEqual(beforeReset);
    expect((await pg.query('select revision::text, reset_revision::text from inventory_state')).rows)
      .toEqual([{ revision: '22', reset_revision: '0' }]);
    expect((await pg.query('select revision::text from customer_state')).rows).toEqual([{ revision: '15' }]);
    expect((await pg.query('select last_value::text, is_called from order_number_seq')).rows)
      .toEqual([{ last_value: '1', is_called: true }]);

    expect((await pg.query(`select tgname from pg_trigger
      join pg_class on pg_class.oid = tgrelid join pg_namespace on pg_namespace.oid = relnamespace
      where nspname = 'public' and not tgisinternal`)).rows).toEqual([]);

    const result = await pg.transaction((tx) => resetBusinessData((statement) => tx.query(statement), async (manifest) => {
      expect(manifest).toEqual(beforeReset);
      expect(manifest.retained_images).toMatchObject([{ productId: product, fileId: 'a'.repeat(24) }]);
    }));
    expect(result).toEqual({ deleted: { customers: '1', orders: '1', products: '1', companies: '1', order_items: '1',
      order_mutations: '1', order_status_history: '1', stock_movements: '2', product_image_mutations: '1',
      stock_imports: '1' }, loginUsers: '1', retainedImageFiles: 1 });
    expect((await pg.query('select revision::text, reset_revision::text, stock_import_generation::text from inventory_state')).rows).toEqual([
      { revision: '23', reset_revision: '23', stock_import_generation: '1' },
    ]);
    expect((await pg.query('select revision::text from customer_state')).rows).toEqual([{ revision: '16' }]);
    expect((await pg.query('select password_hash from users')).rows).toEqual([{ password_hash: 'fixture-hash' }]);
    expect((await pg.query('select refresh_hash from auth_sessions')).rows).toEqual([{ refresh_hash: 'b'.repeat(64) }]);
    expect((await pg.query('select key from auth_login_limits')).rows).toEqual([{ key: 'fixture-limit' }]);
    expect(await migrationJournal()).toEqual(appliedMigrations);
    await pg.query("insert into customers (id, name) values ($1, 'Fresh customer')", [customer]);
    expect((await insertOrder()).rows[0].order_number).toBe('ORD-000001');
  } finally {
    await pg.close();
  }
}, 20_000);
