import { Pool } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import { env } from '../config/env.js';
import * as schema from './schema/index.js';

let database: ReturnType<typeof createDatabase> | undefined;

function createDatabase(connectionString: string) {
  const pool = new Pool({ connectionString, max: 3 });
  pool.on('error', () => console.error('Idle Neon connection failed'));
  return drizzle({ client: pool, schema });
}

export function getDatabase() {
  if (env.NODE_ENV === 'test') {
    throw new Error('Tests must inject an isolated database');
  }
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required for database access');
  }

  database ??= createDatabase(env.DATABASE_URL);
  return database;
}
