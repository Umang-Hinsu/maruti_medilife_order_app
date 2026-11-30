import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import bcrypt from 'bcryptjs';
import { and, count, eq, isNull, sql } from 'drizzle-orm';
import { getDatabase } from '../src/db/client.js';
import { authSessions } from '../src/db/schema/auth.js';
import { users } from '../src/db/schema/users.js';
import { passwordSchema, usernameSchema } from '../src/modules/auth/credentials.js';

class ProvisioningError extends Error {}

async function readPassword() {
  if (!process.stdin.isTTY) throw new ProvisioningError('Run user:create from an interactive terminal.');
  const muted = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const prompt = createInterface({ input: process.stdin, output: muted, terminal: true });
  const abort = new AbortController();
  prompt.once('SIGINT', () => abort.abort());
  try {
    process.stdout.write('Password (hidden): ');
    const password = await prompt.question('', { signal: abort.signal });
    process.stdout.write('\nConfirm password (hidden): ');
    const confirmation = await prompt.question('', { signal: abort.signal });
    if (password !== confirmation || password.length < 12 || !passwordSchema.safeParse(password).success) {
      throw new ProvisioningError('Use a matching password of at least 12 characters and at most 72 UTF-8 bytes.');
    }
    return password;
  } finally {
    prompt.close();
    process.stdout.write('\n');
  }
}

async function run() {
  const [name, option, ...extra] = process.argv.slice(2);
  const username = usernameSchema.safeParse(name);
  const resetPassword = option === '--reset-password';
  if (!username.success || (option !== undefined && !resetPassword) || extra.length) {
    throw new ProvisioningError('Usage: npm run user:create -- <username> [--reset-password]');
  }
  const passwordHash = await bcrypt.hash(await readPassword(), 12);
  const db = getDatabase();
  try {
    await db.transaction(async (txn) => {
      await txn.execute(sql`select pg_advisory_xact_lock(1591480482, 3)`);
      const [existing] = await txn.select({ id: users.id }).from(users)
        .where(eq(users.username, username.data));
      if (resetPassword) {
        if (!existing) throw new ProvisioningError('That username does not exist.');
        await txn.update(users).set({ passwordHash }).where(eq(users.id, existing.id));
        await txn.update(authSessions).set({ revokedAt: new Date() })
          .where(and(eq(authSessions.userId, existing.id), isNull(authSessions.revokedAt)));
        return;
      }
      if (existing) throw new ProvisioningError('That username is already in use.');
      const [active] = await txn.select({ total: count() }).from(users).where(eq(users.active, true));
      if (active.total >= 2) throw new ProvisioningError('The two active user slots are already in use.');
      await txn.insert(users).values({ username: username.data, passwordHash });
    });
    console.log(resetPassword ? 'Password reset.' : 'User provisioned.');
  } finally {
    await db.$client.end();
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof ProvisioningError ? error.message : 'User provisioning failed.');
  process.exitCode = 1;
});
