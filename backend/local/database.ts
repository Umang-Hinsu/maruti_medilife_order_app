import { fileURLToPath } from 'node:url';
import { Client } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import { migrate } from 'drizzle-orm/neon-serverless/migrator';

class DatabaseCommandError extends Error {}

async function run() {
  const command = process.argv[2];
  if (command !== 'check' && command !== 'migrate' && command !== 'image-cleanup') {
    throw new DatabaseCommandError('Use db:check, db:migrate or images:cleanup.');
  }

  const shouldMigrate = command === 'migrate';
  const cleanup = command === 'image-cleanup';
  if (cleanup && process.env.IMAGE_CLEANUP_CONFIRM !== '1') {
    throw new DatabaseCommandError('Set IMAGE_CLEANUP_CONFIRM=1 for the intended cleanup target.');
  }
  const urlKey = shouldMigrate || cleanup ? 'DATABASE_MIGRATION_URL' : 'DATABASE_URL';
  const connectionString = process.env[urlKey];
  const target = URL.parse(connectionString ?? '');
  if (!connectionString || !target || !['postgres:', 'postgresql:'].includes(target.protocol)
      || !target.hostname.endsWith('.neon.tech') || !target.searchParams.has('sslmode')
      || !['require', 'verify-ca', 'verify-full'].includes(target.searchParams.get('sslmode') ?? '')) {
    throw new DatabaseCommandError(`${urlKey} must be a TLS-enabled Neon PostgreSQL URL.`);
  }

  const databaseName = decodeURIComponent(target.pathname.slice(1));
  if ((shouldMigrate || cleanup) && (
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
  } finally {
    await client.end();
  }
}

run().catch((error: unknown) => {
  // Driver errors may include connection details. Print only an allowlisted SQLSTATE.
  const code = typeof error === 'object' && error !== null && 'code' in error
    && typeof error.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code)
    ? ` (${error.code})` : '';
  const safeMessage = error instanceof DatabaseCommandError ? error.message : `Database command failed${code}.`;
  console.error(safeMessage);
  process.exitCode = 1;
});
