import { createHash } from 'node:crypto';
import type { RequestHandler, Response } from 'express';
import { parseProductLedger } from './excel.parser.js';
import { compareLedger } from './stock-import.service.js';
import type { ImportStore } from './stock-import.confirmation.js';
import type { ReadCatalog, WorkbookIssue } from './stock-import.types.js';
import { importConfirmationSchema, importHistoryQuery, importIdSchema } from './stock-import.validation.js';

const checksum = (file: Buffer) => createHash('sha256').update(file).digest('hex');

function invalidWorkbook(res: Response, fileChecksum: string, errors: WorkbookIssue[], warnings: WorkbookIssue[] = []) {
  res.status(422).json({
    error: { code: 'INVALID_WORKBOOK', message: 'Workbook failed validation.' },
    data: { fileChecksum, validationErrors: errors.slice(0, 100), validationErrorCount: errors.length, warnings },
  });
}

export function previewStockImport(readCatalog: ReadCatalog): RequestHandler {
  return async (req, res) => {
    const file = req.file!.buffer;
    const fileChecksum = checksum(file);
    const parsed = await parseProductLedger(file);
    if (!parsed.valid) {
      invalidWorkbook(res, fileChecksum, parsed.errors);
      return;
    }
    const ledger = parsed.ledger;
    const catalog = await readCatalog(ledger);
    const result = compareLedger(ledger, catalog);
    if (!result.valid) {
      invalidWorkbook(res, fileChecksum, result.errors, result.warnings);
      return;
    }

    const { valid: _valid, matches: _matches, ...preview } = result;
    res.json({
      data: {
        ...preview, fileChecksum, inventoryRevision: catalog.revision, worksheet: ledger.worksheet,
        workbookFormat: ledger.format, validationErrors: [],
      },
    });
  };
}

export function confirmStockImport(store: ImportStore): RequestHandler {
  return async (req, res) => {
    const fields = importConfirmationSchema.safeParse(req.body);
    if (!fields.success) {
      res.status(400).json({ error: { code: 'INVALID_CONFIRMATION', message: 'Provide a checksum, expected inventory revision and import request UUID.' } });
      return;
    }
    const file = req.file!;
    const fileChecksum = checksum(file.buffer);
    if (fields.data.fileChecksum !== fileChecksum) {
      res.status(409).json({ error: { code: 'CHECKSUM_MISMATCH', message: 'Workbook differs from the preview. Request a new preview.' } });
      return;
    }
    const parsed = await parseProductLedger(file.buffer);
    if (!parsed.valid) {
      invalidWorkbook(res, fileChecksum, parsed.errors);
      return;
    }
    const fileName = file.originalname.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255) || 'ProductLedger.XLS';
    const result = await store.confirm({ ...fields.data, ledger: parsed.ledger, actorId: res.locals.user.id, fileName });
    switch (result.kind) {
      case 'applied':
        res.json({ data: result.data });
        return;
      case 'invalid':
        invalidWorkbook(res, fileChecksum, result.errors, result.warnings);
        return;
      case 'stale':
        res.status(409).json({
          error: { code: 'STALE_INVENTORY_REVISION', message: 'Inventory changed. Request a new preview.' },
          data: { inventoryRevision: result.inventoryRevision },
        });
        return;
      case 'requestConflict':
        res.status(409).json({ error: { code: 'IMPORT_REQUEST_CONFLICT', message: 'Import request ID was used with a different payload.' } });
    }
  };
}

export function listStockImports(store: ImportStore): RequestHandler {
  return async (req, res) => {
    const query = importHistoryQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: { code: 'INVALID_PAGINATION', message: 'Provide a positive page and a limit from 1 to 100.' } });
      return;
    }
    res.json(await store.list(query.data.page, query.data.limit));
  };
}

export function getStockImport(store: ImportStore): RequestHandler {
  return async (req, res) => {
    const id = importIdSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: { code: 'INVALID_IMPORT_ID', message: 'Provide an import UUID.' } });
      return;
    }
    const data = await store.get(id.data);
    if (!data) {
      res.status(404).json({ error: { code: 'IMPORT_NOT_FOUND', message: 'Import was not found.' } });
      return;
    }
    res.json({ data });
  };
}

