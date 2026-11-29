import { z } from 'zod';
import { formatMrp } from '@/features/inventory/presentation';
import type { StockImportPreview, StockImportResult } from './contracts';

const groups = [
  ['newCompanies', 'New companies'], ['newProducts', 'New products'],
  ['changedStock', 'Stock changes'], ['changedMrp', 'MRP changes'],
  ['missingCompanies', 'Companies to deactivate'], ['missingProducts', 'Products to deactivate'],
  ['reactivatedCompanies', 'Reactivated companies'], ['reactivatedProducts', 'Reactivated products'],
  ['unchangedProducts', 'Unchanged products'],
] as const;

const issue = z.object({ code: z.string(), message: z.string(), row: z.number().int().positive().nullable() });
export const invalidWorkbook = z.object({
  validationErrors: z.array(issue), validationErrorCount: z.number().int().nonnegative(), warnings: z.array(issue),
});
type Issue = z.infer<typeof issue>;
const formatter = new Intl.NumberFormat('en-IN');
const readable = (value: number) => formatter.format(value);

export function WorkbookIssues({ title, items, total = items.length }: { title: string; items: Issue[]; total?: number }) {
  return items.length > 0 && <section className="import-issues" aria-label={title}>
    <h3>{title} ({readable(total)})</h3>
    <ul>{items.map(({ code, message, row }, index) =>
      <li key={`${code}-${row}-${index}`}>{row !== null && <strong>Row {row}: </strong>}{message}</li>)}</ul>
    {total > items.length && <p>Showing the first {readable(items.length)} issues.</p>}
  </section>;
}

export function PreviewTotals({ preview }: { preview: StockImportPreview }) {
  return <dl className="import-grid import-counts">
    <div><dt>Companies</dt><dd>{readable(preview.totalCompanies)}</dd></div>
    <div><dt>Products</dt><dd>{readable(preview.totalProducts)}</dd></div>
    <div><dt>Imported closing stock</dt><dd>{readable(preview.totalClosingStock)}</dd></div>
  </dl>;
}

export function ImportPreview({ preview }: { preview: StockImportPreview }) {
  return <section className="import-panel" aria-labelledby="import-preview-title">
    <h2 id="import-preview-title">Inventory preview</h2>
    <p>Worksheet {preview.worksheet} · Inventory revision {preview.inventoryRevision}</p>
    <PreviewTotals preview={preview} />
    <WorkbookIssues title="Review warnings" items={preview.warnings} />
    <div className="import-grid import-changes">{groups.map(([key, label]) => {
      const group = preview[key];
      return <details key={key}>
        <summary>{label} <strong>{readable(group.count)}</strong></summary>
        {group.items.length > 0 ? <ul>{group.items.map((row, index) => (
          <li key={row.id ?? index}>
            {'company' in row ? <>{String(row.company)} · {row.name} · {String(row.packing)}</> : row.name}
            {'before' in row && 'after' in row && <span>
              {typeof row.before === 'string' && typeof row.after === 'string'
                ? `MRP ${formatMrp(row.before)} → ${formatMrp(row.after)}`
                : `Stock ${row.before} → ${row.after}`}
            </span>}
            {row.row !== undefined && <small>Row {row.row}</small>}
          </li>
        ))}</ul> : <p>No entries in this category.</p>}
        {group.truncated && <p>Showing the first {readable(group.items.length)} records.</p>}
      </details>;
    })}</div>
  </section>;
}

export function ImportResultCounts({ result }: { result: StockImportResult }) {
  return <dl className="import-grid import-counts">
    {([
      ['totalCompanies', 'Companies'], ['totalProducts', 'Products'], ['totalClosingStock', 'Closing stock'],
      ...groups, ['reportedClosingChanges', 'Recorded closing changes'], ['stockMovements', 'Stock movements'],
    ] as const).flatMap(([key, label]) => {
      const value = result.counts[key];
      return typeof value === 'number' ? [<div key={key}><dt>{label}</dt><dd>{readable(value)}</dd></div>] : [];
    })}
  </dl>;
}
