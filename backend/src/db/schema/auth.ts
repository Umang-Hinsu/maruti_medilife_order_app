import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const authSessions = pgTable('auth_sessions', {
  id: uuid().defaultRandom().primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  refreshHash: text('refresh_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, (table) => [
  index('auth_sessions_user_idx').on(table.userId),
  index('auth_sessions_expiry_idx').on(table.expiresAt),
  check('auth_sessions_hash_format', sql`${table.refreshHash} ~ '^[0-9a-f]{64}$'`),
]);

export const authLoginLimits = pgTable('auth_login_limits', {
  key: text().primaryKey(),
  attempts: integer().notNull(),
  resetsAt: timestamp('resets_at', { withTimezone: true }).notNull(),
}, (table) => [
  index('auth_login_limits_reset_idx').on(table.resetsAt),
  check('auth_login_limits_attempts_positive', sql`${table.attempts} > 0`),
]);
