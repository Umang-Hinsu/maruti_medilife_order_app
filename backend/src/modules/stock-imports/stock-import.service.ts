import { sql } from 'drizzle-orm';
import type { PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { readInventoryState, type InventoryDatabase } from '../../db/inventory-state.js';
import * as schema from '../../db/schema/index.js';
import { productKey } from './stock-import.validation.js';
import type { CatalogSnapshot, Ledger, ReadCatalog, WorkbookIssue } from './stock-import.types.js';

const { companies, products } = schema;

export async function readCatalogSnapshot<T extends PgQueryResultHKT>(
  tx: Pick<InventoryDatabase<T>, 'select'>, ledger: Ledger, revision: bigint,
): Promise<CatalogSnapshot> {
    const catalogCompanies = await tx.select({
      id: companies.id, name: companies.name, normalizedName: companies.normalizedName, active: companies.active,
    }).from(companies);
    const catalogProducts = await tx.select({
      id: products.id, companyId: products.companyId, name: products.name, packing: products.packing,
      normalizedName: products.normalizedName, normalizedPacking: products.normalizedPacking,
      stockQuantity: products.stockQuantity, reportedClosing: products.reportedClosing,
      mrp: products.mrp, active: products.active,
    }).from(products);
    const names = ledger.companies.flatMap((company) => [
      { row: company.row, name: company.name, packing: null },
      ...company.products.map(({ row, name, packing }) => ({ row, name, packing })),
    ]);
    const normalizedRows = await tx.select({
      row: sql<number>`incoming.row`,
      name: sql<string>`lower(btrim(regexp_replace(incoming.name, '[[:space:]]+', ' ', 'g')))`,
      packing: sql<string | null>`lower(btrim(regexp_replace(incoming.packing, '[[:space:]]+', ' ', 'g')))`,
    }).from(sql`jsonb_to_recordset(${JSON.stringify(names)}::jsonb) as incoming(row integer, name text, packing text)`);
    return { revision: revision.toString(), companies: catalogCompanies, products: catalogProducts, normalizedRows };
}

export function createCatalogReader<T extends PgQueryResultHKT>(
  getDb: () => Pick<InventoryDatabase<T>, 'transaction'>,
): ReadCatalog {
  return (ledger) => getDb().transaction(async (tx) => {
    const state = await readInventoryState(tx);
    return readCatalogSnapshot(tx, ledger, state.revision);
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

const DETAIL_LIMIT = 25;
const DISPLAY_LIMIT = 256;

function details<T>(items: T[]) {
  return { count: items.length, items: items.slice(0, DETAIL_LIMIT), truncated: items.length > DETAIL_LIMIT };
}

const display = (value: string) => value.length > DISPLAY_LIMIT ? `${value.slice(0, DISPLAY_LIMIT)}…` : value;

type CompanyDetail = { id?: string; name: string; row?: number };
type ProductDetail = { id?: string; company: string; name: string; packing: string; row?: number };

export function compareLedger(ledger: Ledger, catalog: CatalogSnapshot) {
  const canonical = new Map(catalog.normalizedRows.map((row) => [row.row, row]));
  const byCompanyKey = new Map(catalog.companies.map((company) => [company.normalizedName, company]));
  const byCompanyId = new Map(catalog.companies.map((company) => [company.id, company]));
  const identity = (company: string, name: string, packing: string) => JSON.stringify([company, name, packing]);
  const byProductKey = new Map(catalog.products.map((product) => [
    identity(product.companyId, product.normalizedName, product.normalizedPacking), product,
  ]));
  const seenCompanyKeys = new Set<string>();
  const seenProductIds = new Set<string>();
  const errors: WorkbookIssue[] = [];
  const warnings: WorkbookIssue[] = [];

  const newCompanies: CompanyDetail[] = [];
  const reactivatedCompanies: CompanyDetail[] = [];
  const newProducts: ProductDetail[] = [];
  const reactivatedProducts: ProductDetail[] = [];
  const changedStock: Array<ProductDetail & { before: number; after: number }> = [];
  const changedMrp: Array<ProductDetail & { before: string; after: string }> = [];
  const unchangedProducts: ProductDetail[] = [];
  const matchedCompanies = new Map<number, CatalogSnapshot['companies'][number]>();
  const matchedProducts = new Map<number, CatalogSnapshot['products'][number]>();

  for (const company of ledger.companies) {
    const key = canonical.get(company.row)?.name;
    if (!key || seenCompanyKeys.has(key)) {
      errors.push({ row: company.row, code: key ? 'DUPLICATE_COMPANY' : 'INVALID_COMPANY', message: 'Company heading must have a unique, nonempty database-normalized name.' });
      continue;
    }

    seenCompanyKeys.add(key);
    const existingCompany = byCompanyKey.get(key);
    if (existingCompany) matchedCompanies.set(company.row, existingCompany);
    const companyDetail = { id: existingCompany?.id, name: display(company.name), row: company.row };
    if (!existingCompany) newCompanies.push(companyDetail);
    else if (!existingCompany.active) reactivatedCompanies.push(companyDetail);

    const seenProductKeys = new Set<string>();
    for (const product of company.products) {
      const normalized = canonical.get(product.row);
      const key = normalized?.name && normalized.packing ? productKey(normalized.name, normalized.packing) : '';
      if (!normalized || !key || seenProductKeys.has(key)) {
        errors.push({ row: product.row, code: key ? 'DUPLICATE_PRODUCT' : 'INVALID_PRODUCT', message: 'Product must have a unique, nonempty database-normalized name and packing within its company.' });
        continue;
      }
      seenProductKeys.add(key);
      const existing = existingCompany
        ? byProductKey.get(identity(existingCompany.id, normalized.name, normalized.packing!))
        : undefined;
      const detail = {
        id: existing?.id, company: companyDetail.name, name: display(product.name), packing: display(product.packing), row: product.row,
      };
      if (!existing) {
        newProducts.push(detail);
        continue;
      }
      seenProductIds.add(existing.id);
      matchedProducts.set(product.row, existing);
      const reactivated = !existing.active;
      const stockChanged = existing.stockQuantity !== product.closing;
      const mrpChanged = existing.mrp !== product.mrp;
      if (reactivated) reactivatedProducts.push(detail);
      if (stockChanged) changedStock.push({ ...detail, before: existing.stockQuantity, after: product.closing });
      if (mrpChanged) changedMrp.push({ ...detail, before: existing.mrp, after: product.mrp });
      if (!reactivated && !stockChanged && !mrpChanged) unchangedProducts.push(detail);
    }
  }

  if (errors.length) return { valid: false as const, errors, warnings };

  const missingCompanies = catalog.companies.filter((company) => company.active && !seenCompanyKeys.has(company.normalizedName))
    .map(({ id, name }) => ({ id, name: display(name) }));
  const missingProducts = catalog.products.filter((product) => product.active && !seenProductIds.has(product.id))
    .map(({ id, companyId, name, packing }) => ({
      id, company: display(byCompanyId.get(companyId)?.name ?? ''), name: display(name), packing: display(packing),
    }));
  if (missingCompanies.length || missingProducts.length) {
    warnings.push({ row: null, code: 'ACTIVE_CATALOG_ENTRIES_MISSING', message: 'Active catalog entries are missing. Verify the export is a complete snapshot before future confirmation.' });
  }
  if (ledger.totalClosingStock === 0) {
    warnings.push({ row: null, code: 'ZERO_TOTAL_STOCK', message: 'All rows report zero closing stock. Review the export before future confirmation.' });
  }

  return {
    valid: true as const,
    matches: { companies: matchedCompanies, products: matchedProducts },
    warnings,
    totalCompanies: ledger.companies.length,
    totalProducts: ledger.totalProducts,
    totalClosingStock: ledger.totalClosingStock,
    newCompanies: details(newCompanies),
    missingCompanies: details(missingCompanies),
    reactivatedCompanies: details(reactivatedCompanies),
    newProducts: details(newProducts),
    missingProducts: details(missingProducts),
    reactivatedProducts: details(reactivatedProducts),
    changedStock: details(changedStock),
    changedMrp: details(changedMrp),
    unchangedProducts: details(unchangedProducts),
  };
}

