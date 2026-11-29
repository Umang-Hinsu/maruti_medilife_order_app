# Maruti Medilife — Excel import

## Verified source

ProductLedger.XLS is the only external inventory source. The supplied PharmaCare export is 23,247 bytes and contains an OOXML ZIP package despite its .XLS extension. It has one visible worksheet named Sheet1, a used range of A2:D352, and 350 nonempty rows. Rows 1–7 are reserved for report metadata and blanks. Row 8 contains Product, Packing, Closing and MRP in A:D. The sample has 10 company headings, 323 product rows, ten company subtotals, and a grand total of 2,795 on row 352. These figures describe the inspected sample. The parser discovers the catalog from the uploaded rows.

## Parsing and validation

- The endpoint accepts a single multipart file and parses its bytes in memory with SheetJS CE 0.20.3. It recognizes OOXML ZIP and OLE-backed legacy BIFF workbooks. ZIP entries are checked for size, integrity and encryption before SheetJS parses the workbook. The structural limits are 256 ZIP entries, 16 MiB expanded ZIP data and 50,000 worksheet rows.
- Recognize blank rows, metadata, the fixed header, company headings, product rows and totals. A company heading has text in A and blank B:D. A product has text in A and B and numeric values in C and D. For a total, A and D are blank, B says Total, and C is numeric. The first total closes the open company. A total outside a company closes the entire report.
- Require a subtotal for every company, a final grand total, at least one valid product, matching sums and no populated rows after the grand total. Reject malformed rows, duplicate normalized identities, numeric text, negative stock, stock outside the PostgreSQL integer range, and MRP outside numeric(12,2) or with sub-cent precision. Zero stock and zero MRP are permitted. Formula and Excel error cells in the inventory area are rejected. Errors identify 1-based Excel row numbers where applicable.
- Preserve display spelling and internal whitespace while trimming outer whitespace. For matching, normalize by trimming, collapsing whitespace and lowercasing. Preview computes canonical incoming identities in bulk in PostgreSQL using the same expression as the generated catalog columns. Company name identifies a company. Company ID plus normalized product name and packing identifies a product. Stock and MRP are mutable values. Renamed identities require explicit mapping if they are to retain their IDs.

## Read-only preview

An authenticated user uploads the workbook to POST /api/v1/stock-imports/preview. A read-only repeatable-read transaction obtains the inventory revision and catalog in bulk. Preview reports totals and categorized changes, including the SHA-256 checksum of the uploaded bytes and inventory revision as a decimal string. It writes no staging, catalog, stock, image, or order records. See API.md for the response contract.

Missing active records and zero total stock produce review warnings. Structural validation rejects internally incomplete snapshots. It cannot establish that an otherwise balanced export contains every intended company. The confirmation request attests completeness and manual reconciliation. Preview keeps no workbook or request state.

## Confirmation

After the owner reconciles pending orders in PharmaCare, submit the same workbook to POST /api/v1/stock-imports/confirm with the preview checksum, expected revision and a request UUID. The server validates the bytes again, then checks persistent idempotency and revision under the inventory row lock. It replaces stock and MRP, deactivates missing records, and reactivates returning records while preserving IDs, image paths, and historical orders. Pending order quantities and statuses are left alone.

Changes, movements, import history and any revision increment commit together. A later import may reuse the checksum with a fresh request UUID. Missing products retain their last quantities while inactive. A confirmed identical catalog snapshot still appears in history and retains the current revision.

Every newly confirmed snapshot advances the separate stock import generation, even when the inventory revision stays the same. Order decreases and cancellations can automatically restore known current-generation deductions. Older deductions may already be reflected in the export and require an explicit audited decision when restoration is ambiguous. Imports do not adjust order lines or statuses.

## Tests

Synthetic fixtures cover legacy BIFF and OOXML, validation, authenticated uploads, read-only preview, atomic confirmation, retries, stale revisions, concurrent requests and history. Confirmation integration tests use disposable PostgreSQL. The private source workbook is also tested when present locally and stays outside Git.

[SheetJS CE installation](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/) | [Vercel Function limits](https://vercel.com/docs/functions/limitations)


## Phase 22 interface

Choose an .xls or .xlsx PharmaCare export. The backend decides whether the bytes contain the supported BIFF or OOXML structure. The preview shows authoritative samples and warnings. File replacement or a stale revision invalidates the preview. Confirm explicitly after reconciling pending orders and verify the returned import ID and revision. An uncertain confirmation can be retried with its original file and UUID. Once the server confirms success, local cache sync can be retried separately.

The original private ProductLedger.XLS was absent in this workspace. The earlier documented export measured 23,247 bytes. The isolated browser flow used a 4,096-byte synthetic BIFF workbook. The local server received a 4,299-byte preview body and a 4,713-byte confirmation body including multipart overhead. Set MARUTI_LIVE_IMPORT=1 and run npm run test --prefix frontend -- stock-import.spec.ts to exercise the real confirmation with a fresh disposable database.

## Integration verification

Phase 25 validation parsed the approved workbook in memory. Browser confirmations use synthetic snapshots against an isolated database. Reported measurements are in [Integration test report](INTEGRATION_TEST_REPORT.md).
