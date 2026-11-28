export interface WorkbookIssue {
  code: string;
  message: string;
  row: number | null;
}

export interface LedgerProduct {
  row: number;
  name: string;
  packing: string;
  normalizedName: string;
  normalizedPacking: string;
  closing: number;
  mrp: string;
}

export interface LedgerCompany {
  row: number;
  name: string;
  normalizedName: string;
  products: LedgerProduct[];
}

export interface Ledger {
  format: 'OOXML' | 'BIFF';
  worksheet: string;
  companies: LedgerCompany[];
  totalProducts: number;
  totalClosingStock: number;
}

export type ParseResult =
  | { valid: true; ledger: Ledger }
  | { valid: false; errors: WorkbookIssue[] };

export interface CatalogCompany {
  id: string;
  name: string;
  normalizedName: string;
  active: boolean;
}

export interface CatalogProduct {
  id: string;
  companyId: string;
  name: string;
  packing: string;
  normalizedName: string;
  normalizedPacking: string;
  stockQuantity: number;
  reportedClosing: number;
  mrp: string;
  active: boolean;
}

export interface CatalogSnapshot {
  revision: string;
  companies: CatalogCompany[];
  products: CatalogProduct[];
  normalizedRows: Array<{ row: number; name: string; packing: string | null }>;
}

export type ReadCatalog = (ledger: Ledger) => Promise<CatalogSnapshot>;

