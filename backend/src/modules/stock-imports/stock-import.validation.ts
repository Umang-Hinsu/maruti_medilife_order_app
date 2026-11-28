export const MAX_LEDGER_ROWS = 50_000;
export const MAX_WORKBOOK_BYTES = 16 * 1024 * 1024;
export const MAX_WORKBOOK_ENTRIES = 256;

export const normalizeIdentity = (value: string) => value.trim().replace(/\s+/gu, ' ').toLowerCase();
export const productKey = (name: string, packing: string) => JSON.stringify([name, packing]);

export function isClosingStock(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;
}

export function parseMrp(value: unknown): string | undefined {
  if (typeof value !== 'number' || !/^\d{1,10}(\.\d{1,2})?$/.test(String(value))) return;
  return value.toFixed(2);
}

import { z } from 'zod';

export const importConfirmationSchema = z.strictObject({
  fileChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  expectedInventoryRevision: z.string().regex(/^(0|[1-9][0-9]{0,18})$/)
    .transform(BigInt).refine((revision) => revision <= 9_223_372_036_854_775_807n),
  importRequestId: z.uuid().transform((id) => id.toLowerCase()),
});

export const importHistoryQuery = z.strictObject({
  page: z.string().regex(/^[1-9][0-9]{0,6}$/).transform(Number).default(1),
  limit: z.string().regex(/^[1-9][0-9]{0,2}$/).transform(Number).refine((limit) => limit <= 100).default(20),
});

export const importIdSchema = z.uuid();

