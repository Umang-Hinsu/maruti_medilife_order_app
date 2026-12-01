import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

it('upgrades legacy and imageless products without replacing UUIDs or clearing image paths', async () => {
  const pg = new PGlite();
  const migrations = readMigrationFiles({ migrationsFolder: fileURLToPath(new URL('../drizzle/', import.meta.url)) });
  const imageMigrationIndex = 9;
  const migration = migrations[imageMigrationIndex];
  const migrate = (statements: string[]) => pg.transaction(async (tx) => {
    for (const statement of statements) await tx.exec(statement);
  });
  try {
    for (const { sql } of migrations.slice(0, imageMigrationIndex)) await migrate(sql);
    const companyId = randomUUID();
    const legacyId = randomUUID();
    const emptyId = randomUUID();
    await pg.query("insert into companies (id, name) values ($1, 'Fixture')", [companyId]);
    await pg.query(`
      insert into products (id, company_id, name, packing, mrp, reported_closing, stock_quantity, image_path)
      values ($1, $3, 'Legacy', 'Box', 2.50, 4, 4, 'legacy/item.jpg'), ($2, $3, 'Empty', 'Box', 1, 0, 0, null)
    `, [legacyId, emptyId, companyId]);
    await migrate(migration.sql);
    expect((await pg.query(`
      select id, image_path, image_url, image_file_id, image_version::text, image_updated_at
      from products order by name desc
    `)).rows).toEqual([
      { id: legacyId, image_path: 'legacy/item.jpg', image_url: null, image_file_id: null, image_version: '0', image_updated_at: null },
      { id: emptyId, image_path: null, image_url: null, image_file_id: null, image_version: '0', image_updated_at: null },
    ]);
    await expect(pg.query("update products set image_url = 'https://images.example/item.webp' where id = $1", [emptyId]))
      .rejects.toMatchObject({ code: '23514' });
    await expect(pg.query('update products set image_version = -1 where id = $1', [emptyId]))
      .rejects.toMatchObject({ code: '23514' });
  } finally {
    await pg.close();
  }
}, 20_000);
