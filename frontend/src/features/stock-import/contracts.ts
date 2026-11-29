import type { InventoryRevision } from '@/types/api';

interface WorkbookIssue { code: string; message: string; row: number | null }
interface CompanySample { id?: string; name: string; row?: number }
interface ProductSample extends CompanySample { company: string; packing: string }
interface SampleGroup<T> { count: number; items: T[]; truncated: boolean }

interface ImportSamples {
  newCompanies: SampleGroup<CompanySample>;
  missingCompanies: SampleGroup<CompanySample>;
  reactivatedCompanies: SampleGroup<CompanySample>;
  newProducts: SampleGroup<ProductSample>;
  missingProducts: SampleGroup<ProductSample>;
  reactivatedProducts: SampleGroup<ProductSample>;
  unchangedProducts: SampleGroup<ProductSample>;
  changedStock: SampleGroup<ProductSample & { before: number; after: number }>;
  changedMrp: SampleGroup<ProductSample & { before: string; after: string }>;
}

interface ImportTotals { totalCompanies: number; totalProducts: number; totalClosingStock: number }

export interface StockImportPreview extends ImportTotals, ImportSamples {
  fileChecksum: string;
  inventoryRevision: InventoryRevision;
  worksheet: string;
  workbookFormat: 'OOXML' | 'BIFF';
  warnings: WorkbookIssue[];
  validationErrors: WorkbookIssue[];
}

export interface StockImportResult {
  id: string;
  actorId: string;
  username: string;
  importedAt: string;
  fileName: string;
  fileChecksum: string;
  importRequestId: string;
  baseRevision: InventoryRevision;
  inventoryRevision: InventoryRevision;
  counts: ImportTotals & Record<keyof ImportSamples | 'reportedClosingChanges' | 'stockMovements', number>;
}
