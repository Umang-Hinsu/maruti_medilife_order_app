import { utils, type CellObject, type WorkSheet } from 'xlsx';
import { isClosingStock, MAX_LEDGER_ROWS, normalizeIdentity, parseMrp, productKey } from './stock-import.validation.js';
import type { Ledger, LedgerCompany, ParseResult, WorkbookIssue } from './stock-import.types.js';

const HEADER_ROW = 8;
const columns = ['product', 'packing', 'closing', 'mrp'];
const displayText = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const blank = (value: unknown) => value === undefined || value === null || (typeof value === 'string' && !value.trim());

export function validateLedger(sheet: WorkSheet, format: Ledger['format']): ParseResult {
  const errors: WorkbookIssue[] = [];
  function issue(row: number | null, code: string, message: string) {
    errors.push({ row, code, message });
  }

  const cellsByRow = new Map<number, Map<number, CellObject>>();
  if (sheet['!ref'] && utils.decode_range(sheet['!ref']).e.r >= MAX_LEDGER_ROWS) {
    issue(null, 'WORKSHEET_LIMIT', 'Worksheet exceeds the row limit.');
    return { valid: false, errors };
  }
  for (const [address, cell] of Object.entries(sheet)) {
    if (address.startsWith('!')) continue;
    if (blank(cell.v) && !cell.f && !cell.F && cell.t !== 'e') continue;
    const { r, c } = utils.decode_cell(address);
    const row = r + 1;
    if (row < HEADER_ROW) continue;
    if (row > MAX_LEDGER_ROWS) {
      issue(row, 'WORKSHEET_LIMIT', 'Worksheet exceeds the row limit.');
      return { valid: false, errors };
    }
    if (c >= columns.length) {
      issue(row, 'UNEXPECTED_COLUMN', 'Unexpected populated column outside A:D.');
      continue;
    }
    if (cell.f || cell.F || cell.t === 'e') {
      issue(row, 'UNSUPPORTED_CELL', 'Formula and error cells are unsupported.');
    }
    if (!cellsByRow.has(row)) cellsByRow.set(row, new Map());
    cellsByRow.get(row)!.set(c, cell);
  }

  const header = cellsByRow.get(HEADER_ROW);
  if (!columns.every((name, index) => normalizeIdentity(displayText(header?.get(index)?.v)) === name)) {
    issue(HEADER_ROW, 'INVALID_HEADERS', 'Expected Product, Packing, Closing and MRP in columns A:D.');
    return { valid: false, errors };
  }

  const companies: LedgerCompany[] = [];
  const companyKeys = new Set<string>();
  let group: { company: LedgerCompany; subtotal: number; keys: Set<string> } | undefined;
  let totalClosingStock = 0;
  let totalProducts = 0;
  let grandTotalSeen = false;

  for (const row of [...cellsByRow.keys()].sort((a, b) => a - b)) {
    if (row === HEADER_ROW) continue;
    const cells = cellsByRow.get(row)!;
    const [a, b, c, d] = columns.map((_, i): unknown => cells.get(i)?.v);
    if (grandTotalSeen) {
      issue(row, 'TRAILING_DATA', 'Unexpected data after the grand total.');
      continue;
    }

    if (blank(a) && normalizeIdentity(displayText(b)) === 'total' && blank(d)) {
      const expected = group ? group.subtotal : totalClosingStock;
      const code = group ? 'INVALID_SUBTOTAL' : 'INVALID_GRAND_TOTAL';
      if (typeof c !== 'number' || !Number.isSafeInteger(c) || c < 0 || c !== expected) {
        issue(row, code, `Expected a nonnegative integer total equal to the calculated stock (${expected}).`);
      }
      if (group && group.company.products.length === 0) {
        issue(group.company.row, 'EMPTY_COMPANY', 'Company has no valid product rows.');
      }
      if (!group) grandTotalSeen = true;
      group = undefined;
      continue;
    }

    const name = displayText(a);
    if (name && blank(b) && blank(c) && blank(d)) {
      if (group) issue(row, 'MISSING_SUBTOTAL', 'Previous company is missing its subtotal.');
      const normalizedName = normalizeIdentity(name);
      if (name.includes('\0')) issue(row, 'INVALID_COMPANY', 'Company name contains a null character.');
      if (companyKeys.has(normalizedName)) issue(row, 'DUPLICATE_COMPANY', 'Duplicate normalized company heading.');
      companyKeys.add(normalizedName);
      const company = { row, name, normalizedName, products: [] };
      companies.push(company);
      group = { company, subtotal: 0, keys: new Set() };
      continue;
    }

    const packing = displayText(b);
    const mrp = parseMrp(d);
    if (!group) issue(row, 'PRODUCT_WITHOUT_COMPANY', 'Product row has no open company heading.');
    if (!name || !packing || name.includes('\0') || packing.includes('\0')) {
      issue(row, 'INVALID_PRODUCT', 'Product name and packing must be nonempty text without null characters.');
    }
    if (!isClosingStock(c)) issue(row, 'INVALID_CLOSING', 'Closing stock must be a nonnegative PostgreSQL integer.');
    if (mrp === undefined) issue(row, 'INVALID_MRP', 'MRP must be a nonnegative number with at most two decimal places and ten integer digits.');
    if (!group || !name || !packing || !isClosingStock(c) || mrp === undefined) continue;

    const normalizedName = normalizeIdentity(name);
    const normalizedPacking = normalizeIdentity(packing);
    const key = productKey(normalizedName, normalizedPacking);
    if (group.keys.has(key)) issue(row, 'DUPLICATE_PRODUCT', 'Duplicate normalized product name and packing in this company.');
    group.keys.add(key);
    group.company.products.push({ row, name, packing, normalizedName, normalizedPacking, closing: c, mrp });
    group.subtotal += c;
    totalClosingStock += c;
    totalProducts += 1;
  }

  if (group) issue(group.company.row, 'MISSING_SUBTOTAL', 'Company is missing its subtotal.');
  if (!grandTotalSeen) issue(null, 'MISSING_GRAND_TOTAL', 'The final grand total is missing.');
  if (totalProducts === 0) issue(null, 'EMPTY_SNAPSHOT', 'The workbook contains no valid products.');
  return errors.length
    ? { valid: false, errors }
    : { valid: true, ledger: { format, worksheet: 'Sheet1', companies, totalProducts, totalClosingStock } };
}

