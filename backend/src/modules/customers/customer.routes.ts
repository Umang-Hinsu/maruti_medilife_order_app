import { Router, type RequestHandler, type Response } from 'express';
import { requireAuthentication } from '../auth/router.js';
import type { AuthService } from '../auth/service.js';
import type { CustomerStore } from './customer.service.js';
import { customerCreate, customerId, customerQuery, customerUpdate } from './customer.validation.js';
import { sendSnapshot } from '../sync/snapshot.js';

function invalid(res: Response, issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>) {
  res.status(400).json({ error: {
    code: 'INVALID_CUSTOMER_INPUT', message: 'Check the customer request fields.',
    details: issues.map(({ path, message }) => ({ field: path.join('.'), message })),
  } });
}

function missing(res: Response) {
  res.status(404).json({ error: { code: 'CUSTOMER_NOT_FOUND', message: 'Customer was not found.' } });
}

export function createCustomerRouter(auth: AuthService, store: CustomerStore) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.vary('Authorization');
    next();
  }, requireAuthentication(auth));

  router.param('id', (req, res, next, value: string) => {
    if (!customerId.safeParse(value).success) {
      return invalid(res, [{ path: ['id'], message: 'Provide a valid customer UUID.' }]);
    }
    next();
  });

  router.get('/', async (req, res) => {
    const query = customerQuery.safeParse(req.query);
    if (!query.success) return invalid(res, query.error.issues);
    res.json(await store.list(query.data));
  });

  router.get('/version', async (_req, res) => {
    res.json({ data: await store.version() });
  });

  router.get('/snapshot', async (req, res) => {
    sendSnapshot(res, await store.snapshot(req.get('if-none-match')));
  });

  router.get('/:id', async (req, res) => {
    const customer = await store.get(req.params.id);
    if (!customer) return missing(res);
    res.json({ data: customer });
  });

  router.post('/', async (req, res) => {
    const body = customerCreate.safeParse(req.body);
    if (!body.success) return invalid(res, body.error.issues);
    res.status(201).json(await store.create(body.data));
  });

  router.patch('/:id', async (req, res) => {
    const body = customerUpdate.safeParse(req.body);
    if (!body.success) return invalid(res, body.error.issues);
    const result = await store.update(req.params.id, body.data);
    if (!result) return missing(res);
    res.json(result);
  });

  const setActive = (active: boolean): RequestHandler<{ id: string }> => async (req, res) => {
    const result = await store.setActive(req.params.id, active);
    if (!result) return missing(res);
    res.json(result);
  };
  router.delete('/:id', setActive(false));
  router.patch('/:id/restore', setActive(true));

  return router;
}
