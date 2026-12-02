import { Router } from 'express';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { customerState, inventoryState } from '../../db/schema/index.js';
import { requireAuthentication } from '../auth/router.js';
import type { AuthService } from '../auth/service.js';

export function createSyncVersionReader<T extends PgQueryResultHKT>(getDb: () => Pick<PgDatabase<T>, 'select'>) {
  return async () => {
    const [state] = await getDb().select({
      inventoryRevision: inventoryState.revision, customerRevision: customerState.revision,
      resetRevision: inventoryState.resetRevision,
    }).from(inventoryState).crossJoin(customerState);
    if (!state) throw new Error('Synchronization state row is missing');
    return { inventoryRevision: state.inventoryRevision.toString(), customerRevision: state.customerRevision.toString(),
      ...(state.resetRevision > 0n ? { resetRevision: state.resetRevision.toString() } : {}) };
  };
}

export function createSyncRouter(auth: AuthService, readVersion: ReturnType<typeof createSyncVersionReader>) {
  const router = Router();
  router.get('/version', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.vary('Authorization');
    next();
  }, requireAuthentication(auth), async (_req, res) => {
    res.json({ data: await readVersion() });
  });
  return router;
}
