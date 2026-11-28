import { Router } from 'express';
import { z } from 'zod';
import { requireAuthentication } from '../auth/router.js';
import type { AuthService } from '../auth/service.js';
import type { DashboardStore } from './dashboard.service.js';

const date = z.iso.date().refine((value) => !value.startsWith('0000-'));
const dashboardQuery = z.strictObject({ from: date.optional(), to: date.optional() })
  .refine(({ from, to }) => !from || !to || from <= to);

export function createDashboardRouter(auth: AuthService, store: DashboardStore) {
  const router = Router();
  router.get('/summary', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.vary('Authorization');
    next();
  }, requireAuthentication(auth), async (req, res) => {
    const query = dashboardQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: {
        code: 'INVALID_DATE_RANGE',
        message: 'Use YYYY-MM-DD dates and a from date on or before the to date.',
      } });
      return;
    }
    res.json({ data: await store.summary(query.data) });
  });
  return router;
}
