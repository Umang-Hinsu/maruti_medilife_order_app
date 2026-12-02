import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { Client, DatabaseError } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import { migrate } from 'drizzle-orm/neon-serverless/migrator';
import { inspectBusinessReset, resetBusinessData } from './business-reset.js';

class DatabaseCommandError extends Error {}

async function run() {
  const command = process.argv[2];
  if (command !== 'check' && command !== 'migrate' && command !== 'image-cleanup'
    && command !== 'reset-inspect' && command !== 'reset-business') {
    throw new DatabaseCommandError('Use db:check, db:migrate, images:cleanup, db:reset:inspect or db:reset:business.');
  }

  const shouldMigrate = command === 'migrate';
  const cleanup = command === 'image-cleanup';
  if (cleanup && process.env.IMAGE_CLEANUP_CONFIRM !== '1') {
    throw new DatabaseCommandError('Set IMAGE_CLEANUP_CONFIRM=1 for the intended cleanup target.');
  }
  const reset = command === 'reset-business';
  const inspect = command === 'reset-inspect';
  const direct = shouldMigrate || cleanup || reset || inspect;
  const manifestPath = process.env.BUSINESS_RESET_MANIFEST;
  const recoveryPoint = process.env.BUSINESS_RESET_RECOVERY_POINT;
  if (reset && (process.env.BUSINESS_RESET_CONFIRM !== '1' || !manifestPath || !recoveryPoint)) {
    throw new DatabaseCommandError('Set BUSINESS_RESET_CONFIRM=1, BUSINESS_RESET_MANIFEST and BUSINESS_RESET_RECOVERY_POINT for the verified target.');
  }
  const urlKey = direct ? 'DATABASE_MIGRATION_URL' : 'DATABASE_URL';
  const connectionString = process.env[urlKey];
  const target = URL.parse(connectionString ?? '');
  if (!connectionString || !target || !['postgres:', 'postgresql:'].includes(target.protocol)
      || !target.hostname.endsWith('.neon.tech') || !target.searchParams.has('sslmode')
      || !['require', 'verify-ca', 'verify-full'].includes(target.searchParams.get('sslmode') ?? '')) {
    throw new DatabaseCommandError(`${urlKey} must be a TLS-enabled Neon PostgreSQL URL.`);
  }

  const databaseName = decodeURIComponent(target.pathname.slice(1));
  if (direct && (
    target.hostname.split('.')[0]?.endsWith('-pooler')
    || target.hostname !== process.env.DATABASE_MIGRATION_HOST
    || databaseName !== process.env.DATABASE_MIGRATION_NAME
  )) {
    throw new DatabaseCommandError('Set the expected direct Neon host and database name before making changes.');
  }

  const client = new Client({ connectionString, connectionTimeoutMillis: 10000 });
  try {
    await client.connect();
    const result = await client.query<{ database_name: string }>(
      'select current_database() as database_name',
    );
    if (!databaseName || result.rows[0]?.database_name !== databaseName) {
      throw new DatabaseCommandError('The connected database does not match the configured target.');
    }
    console.log('Connected to the configured Neon database.');

    if (shouldMigrate) {
      // Hold a session lock until this direct connection closes.
      await client.query('select pg_advisory_lock(1591480482, 2)');
      const migrationsFolder = fileURLToPath(new URL('../../drizzle/', import.meta.url));
      await migrate(drizzle({ client }), { migrationsFolder });
      console.log('Drizzle migrations applied.');
    }
    if (cleanup) {
      const schema = await import('../src/db/schema/index.js');
      const { createImageMutations } = await import('../src/modules/product-images/image-mutations.js');
      const { parseImageKitConfig } = await import('../src/config/imagekit.js');
      if (!parseImageKitConfig(process.env)) throw new DatabaseCommandError('ImageKit storage configuration is required.');
      const database = drizzle({ client, schema });
      const result = await createImageMutations(() => database).cleanup();
      console.log(`Processed ${result.processed}, cleared ${result.deleted}, pending retry ${result.pending}.`);
    }
    if (inspect) {
      const columns = await client.query(`select column_name, data_type, is_nullable, column_default
        from information_schema.columns where table_schema = 'public' and table_name = 'customers'
        order by ordinal_position`);
      const indexes = await client.query(`select indexname from pg_indexes
        where schemaname = 'public' and tablename = 'customers' order by indexname`);
      const { rows: [objects] } = await client.query<{
        image_journal: boolean; migration_journal: boolean; sequence: boolean; order_default: string | null;
      }>(`select to_regclass('public.product_image_mutations') is not null as image_journal,
        to_regclass('drizzle.__drizzle_migrations') is not null as migration_journal,
        to_regclass('public.order_number_seq') is not null as sequence,
        (select column_default from information_schema.columns where table_schema = 'public'
          and table_name = 'orders' and column_name = 'order_number') as order_default`);
      const migrations = objects.migration_journal
        ? (await client.query('select created_at::text from drizzle.__drizzle_migrations order by created_at')).rows : [];
      const summary = objects.image_journal ? await inspectBusinessReset((statement) => client.query(statement)) : undefined;
      console.log(JSON.stringify({ counts: summary?.counts, pendingImageOperations: summary?.pending_images,
        retainedImageFiles: summary?.retained_images.length, customerColumns: columns.rows,
        customerIndexes: indexes.rows, appliedMigrationTimestamps: migrations, databaseObjects: objects }));
    }
    if (reset) {
      await client.query('begin');
      try {
        await client.query('select pg_advisory_xact_lock(1591480482, 2)');
        const summary = await resetBusinessData((statement) => client.query(statement), async (manifest) => {
          await writeFile(manifestPath!, JSON.stringify({ recoveryPoint, ...manifest }, null, 2), { flag: 'wx', mode: 0o600 });
        });
        await client.query('commit');
        console.log(JSON.stringify(summary));
      } catch (error) {
        await client.query('rollback');
        console.error('Business reset transaction rolled back.');
        if (error instanceof Error && error.message === 'Resolve image operations and pending cleanup before resetting business data.') {
          throw new DatabaseCommandError(error.message);
        }
        throw error;
      }
    }
  } finally {
    await client.end();
  }
}

run().catch((error: unknown) => {
  // Raw driver messages and DETAIL fields can contain connection data or row values.
  const pgError = error instanceof DatabaseError ? error : undefined;
  const code = pgError?.code && /^[0-9A-Z]{5}$/.test(pgError.code) ? pgError.code : undefined;
  const fields = [code && `SQLSTATE ${code}`,
    pgError?.table && /^[a-z_][a-z0-9_]*$/.test(pgError.table) && `table ${pgError.table}`,
    pgError?.constraint && /^[a-z_][a-z0-9_]*$/.test(pgError.constraint) && `constraint ${pgError.constraint}`,
  ].filter(Boolean).join(', ');
  const detail = code === '23001' ? ' A RESTRICT constraint blocked the change because dependent rows still exist.'
    : code === '23503' ? ' The change violates a foreign key constraint.' : '';
  console.error(error instanceof DatabaseCommandError ? error.message
    : `Database command failed${fields ? ` (${fields})` : ''}.${detail}`);
  process.exitCode = 1;
});
