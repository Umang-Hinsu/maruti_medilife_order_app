import { api } from '@/lib/api/client';
import type { ApiResponse, Paginated } from '@/types/api';
import type { StockImportPreview, StockImportResult } from './contracts';

export const stockImportsKey = ['stock-imports'] as const;
const configured = Number(import.meta.env.VITE_STOCK_IMPORT_MAX_BYTES);
export const maxImportBytes = Number.isInteger(configured) && configured > 0 && configured <= 4_000_000 ? configured : 3_500_000;

export interface ImportAttempt {
  file: File;
  preview: StockImportPreview;
  requestId: string;
}

function ledgerForm(file: File) {
  const body = new FormData();
  body.append('file', file);
  return body;
}

export async function previewImport(file: File, signal: AbortSignal) {
  return (await api.post<ApiResponse<StockImportPreview>>('/stock-imports/preview', ledgerForm(file), { signal })).data.data;
}

export async function confirmImport({ file, preview, requestId }: ImportAttempt) {
  const body = ledgerForm(file);
  body.append('fileChecksum', preview.fileChecksum);
  body.append('expectedInventoryRevision', preview.inventoryRevision);
  body.append('importRequestId', requestId);
  return (await api.post<ApiResponse<StockImportResult>>('/stock-imports/confirm', body)).data.data;
}

export async function listImports(page: number, signal: AbortSignal) {
  return (await api.get<Paginated<StockImportResult>>('/stock-imports', { signal, params: { page, limit: 20 } })).data;
}

export async function getImport(id: string, signal: AbortSignal) {
  return (await api.get<ApiResponse<StockImportResult>>(`/stock-imports/${id}`, { signal })).data.data;
}
