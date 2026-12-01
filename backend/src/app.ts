import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { getDatabase } from './db/client.js';
import { handleError, notFound } from './middleware/errors.js';
import { createAuthRouter } from './modules/auth/router.js';
import { createAuthService } from './modules/auth/service.js';
import { healthRouter } from './modules/health/router.js';
import { createStockImportRouter } from './modules/stock-imports/stock-import.routes.js';
import { createCatalogReader } from './modules/stock-imports/stock-import.service.js';
import { createImportStore } from './modules/stock-imports/stock-import.confirmation.js';
import { createCatalogRouter } from './modules/catalog/catalog.routes.js';
import { createCatalogStore } from './modules/catalog/catalog.service.js';
import { createCustomerRouter } from './modules/customers/customer.routes.js';
import { createCustomerStore } from './modules/customers/customer.service.js';
import { createOrderRouter } from './modules/orders/order.routes.js';
import { createOrderStore } from './modules/orders/order.service.js';
import { createDashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { createDashboardStore } from './modules/dashboard/dashboard.service.js';
import { createSyncRouter, createSyncVersionReader } from './modules/sync/sync.routes.js';

import { createImageMutations } from './modules/product-images/image-mutations.js';
import { createProductImageRouter } from './modules/product-images/image.routes.js';

export function createApp(frontendOrigin = env.FRONTEND_ORIGIN, {
  auth = createAuthService(getDatabase, env.JWT_SECRET),
  secureCookies = env.NODE_ENV === 'production' || process.env.VERCEL === '1',
  readCatalog = createCatalogReader(getDatabase),
  importStore = createImportStore(getDatabase),
  catalog = createCatalogStore(getDatabase),
  imageMutations = createImageMutations(getDatabase),
  customers = createCustomerStore(getDatabase),
  orders = createOrderStore(getDatabase),
  dashboard = createDashboardStore(getDatabase),
  readSyncVersion = createSyncVersionReader(getDatabase),
  stockImportMaxBytes = env.STOCK_IMPORT_MAX_BYTES,
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use('/api/v1', (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  app.use(cors({
    origin: (origin, callback) => callback(null, Boolean(origin && origin === frontendOrigin)),
    credentials: true,
    exposedHeaders: ['ETag'],
  }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/api/v1', healthRouter);
  app.use('/api/v1/auth', createAuthRouter(auth, frontendOrigin, secureCookies));
  app.use('/api/v1/stock-imports', createStockImportRouter(auth, readCatalog, stockImportMaxBytes, importStore));
  app.use('/api/v1', createProductImageRouter(auth, frontendOrigin, imageMutations));
  app.use('/api/v1', createCatalogRouter(auth, catalog));
  app.use('/api/v1/customers', createCustomerRouter(auth, customers));
  app.use('/api/v1/orders', createOrderRouter(auth, orders));
  app.use('/api/v1/dashboard', createDashboardRouter(auth, dashboard));
  app.use('/api/v1/sync', createSyncRouter(auth, readSyncVersion));
  app.use(notFound);
  app.use(handleError);
  return app;
}

export default createApp();
