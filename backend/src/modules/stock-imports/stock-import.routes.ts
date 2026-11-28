import { Router } from 'express';
import { receiveLedger } from '../../middleware/upload.middleware.js';
import { requireAuthentication } from '../auth/router.js';
import type { AuthService } from '../auth/service.js';
import { confirmStockImport, getStockImport, listStockImports, previewStockImport } from './stock-import.controller.js';
import type { ImportStore } from './stock-import.confirmation.js';
import type { ReadCatalog } from './stock-import.types.js';

export function createStockImportRouter(auth: AuthService, readCatalog: ReadCatalog, maxFileBytes: number, store: ImportStore) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  }, requireAuthentication(auth));
  router.post('/preview', receiveLedger(maxFileBytes), previewStockImport(readCatalog));
  router.post('/confirm', receiveLedger(maxFileBytes, 3), confirmStockImport(store));
  router.get('/', listStockImports(store));
  router.get('/:id', getStockImport(store));
  return router;
}

