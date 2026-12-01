import { Router, type Response } from 'express';
import { requireAuthentication } from '../auth/router.js';
import type { AuthService } from '../auth/service.js';
import type { CatalogStore } from './catalog.service.js';
import { catalogId, companyQuery, productImage, productQuery } from './catalog.validation.js';
import { sendSnapshot } from '../sync/snapshot.js';

function error(res: Response, status: number, code: string, message: string) {
  res.status(status).json({ error: { code, message } });
}

export function createCatalogRouter(auth: AuthService, catalog: CatalogStore) {
  const router = Router();
  for (const path of ['/companies', '/products', '/inventory']) {
    router.use(path, (_req, res, next) => {
      res.set('Cache-Control', 'private, no-store');
      res.vary('Authorization');
      next();
    }, requireAuthentication(auth));
  }

  router.get('/companies', async (req, res) => {
    const query = companyQuery.safeParse(req.query);
    if (!query.success) return error(res, 400, 'INVALID_QUERY', 'Provide a valid company filter.');
    res.json({ data: await catalog.companies(query.data.active) });
  });

  router.get('/companies/:id', async (req, res) => {
    const id = catalogId.safeParse(req.params.id);
    const query = companyQuery.safeParse(req.query);
    if (!id.success || !query.success) return error(res, 400, 'INVALID_QUERY', 'Provide a valid company UUID and filter.');
    const [company] = await catalog.companies(query.data.active, id.data);
    if (!company) return error(res, 404, 'COMPANY_NOT_FOUND', 'Company was not found.');
    res.json({ data: company });
  });

  router.get('/products', async (req, res) => {
    const query = productQuery.safeParse(req.query);
    if (!query.success) return error(res, 400, 'INVALID_QUERY', 'Provide valid product filters and pagination.');
    res.json(await catalog.products(query.data));
  });

  router.get('/products/:id', async (req, res) => {
    const id = catalogId.safeParse(req.params.id);
    const query = companyQuery.safeParse(req.query);
    if (!id.success || !query.success) return error(res, 400, 'INVALID_QUERY', 'Provide a valid product UUID and filter.');
    const product = await catalog.product(id.data, query.data.active);
    if (!product) return error(res, 404, 'PRODUCT_NOT_FOUND', 'Product was not found.');
    res.json({ data: product });
  });

  router.patch('/products/:id/image', async (req, res) => {
    const id = catalogId.safeParse(req.params.id);
    const body = productImage.safeParse(req.body);
    if (!id.success || !body.success) return error(res, 400, 'INVALID_IMAGE_PATH', 'Provide a valid product UUID and a safe image path or null.');
    const result = await catalog.updateImage(id.data, body.data.imagePath);
    if (!result) return error(res, 404, 'PRODUCT_NOT_FOUND', 'Product was not found.');
    if (result.kind === 'managed') return error(res, 409, 'MANAGED_IMAGE_REQUIRES_IMAGE_WORKFLOW', 'Use the managed image workflow for this product.');
    res.json({ data: result.data });
  });

  router.get('/inventory/version', async (_req, res) => {
    res.json({ data: await catalog.version() });
  });

  router.get('/inventory/snapshot', async (req, res) => {
    sendSnapshot(res, await catalog.snapshot(req.get('if-none-match')));
  });

  return router;
}
