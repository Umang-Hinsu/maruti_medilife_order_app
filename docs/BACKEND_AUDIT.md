# Phase 12 backend audit

**Readiness: NOT READY for production.** The isolated backend suite exercises the business workflows. Deployment verification still requires a dedicated Neon target, the real Git history, a commercial Vercel project and browser tests against the intended domains.

## Scope and requirements

Reviewed AGENTS.md, the project specifications in docs, ProductLedger.XLS, backend application and local entry points, middleware, auth, stock imports, catalog, customers, orders, billing, dashboard and sync modules, schema and migration files, package manifest and lockfile, environment example, Vercel configuration and all ten backend test files.

- The Express and TypeScript API uses Drizzle with a transaction-capable Neon WebSocket pool. Local provisioning uses bcrypt with cost 12 and an advisory lock to enforce two active slots through the CLI. There is no registration route or role distinction. Direct database provisioning must follow the same two-user rule.
- The actual PharmaCare file passed parsing and confirmation in an isolated database. Its bytes are OOXML despite the XLS extension. Generated BIFF8 fixtures independently cover legacy XLS. Companies and products are discovered dynamically using normalized company, product name and packing. Validation covers headers, sequences, stock, MRP, duplicates and totals. Complete accepted snapshots replace closing stock, retain image paths and historical IDs, deactivate missing entries and reactivate returning entities. The API cannot independently prove that the export covers the entire inventory or that the owner's PharmaCare reconciliation occurred. Confirmation is the operator attestation.
- Orders confirm, edit, cancel, reconcile and change billing status through authenticated live endpoints. Prices and historical data are snapshotted, and decimal arithmetic uses integer cents. Billing itself does not mutate stock. A fresh import makes earlier deductions ambiguous, and the API requires an audited resolution before restoring them. The billing flag applies to billed quantity and line changes and billed cancellations. API.md previously described all billed edits as setting it. Notes-only edits preserve the flag as specified in BACKEND.md.
- Inventory and customer revision and snapshot contracts exist. The React PWA, IndexedDB client, cache invalidation and logout coordination, online-only UI behavior, and approved mobile and PC dashboard layouts cannot be verified in this backend-only workspace. Separate Vercel project creation remains a deployment task.

## Security and dependencies

- Reviewed bcrypt password handling, HS256 issuer/audience/expiration validation, active-user and session checks, atomic refresh rotation, current-cookie logout, and PostgreSQL login throttling shared by app instances. Public user payloads exclude hashes. Cookie mutations require an exact origin and custom CSRF header. The browser must serialize refresh and logout across tabs. If refresh wins and logout sends the consumed cookie, that cookie cannot revoke the rotated session. Cross-site cookie support and production client IP extraction require target-platform checks. [Vercel request headers](https://vercel.com/docs/headers/request-headers)
- JSON is bounded to 100 KiB. Workbook upload limits apply before parsing and use bounded memory. File signatures, workbook structure, ZIP entry limits and checksums are validated. User values in SQL are bound parameters, including JSON bulk operations. Image paths are restricted to safe relative segments with an optional leading slash. Production configuration now fails early for missing database, JWT or origin settings and for an HTTP frontend origin. API no-store headers now apply before body parsing.
- Shared responses contain generic 500 messages and no stack traces. Application logging uses fixed messages without request contents or credentials. A filename-only working-tree scan found the documented placeholders in `.env.example`. The workspace has no Git metadata, so neither tracked files nor historical secrets were verified. Scan the real repository before production and rotate any confirmed exposed credentials.
- Full npm audit reported four moderate package entries from one esbuild development-server advisory under `drizzle-kit → @esbuild-kit/esm-loader → @esbuild-kit/core-utils → esbuild`. npm proposes downgrading Drizzle Kit from 0.31.11 to 0.18.1, a breaking change. The existing migration workflow was retained. Production-only npm audit reported zero advisories. [esbuild advisory](https://github.com/advisories/GHSA-67mh-4wv8-2f99)
- The lockfile pins SheetJS CE 0.20.3 from the official vendor CDN. It is above the fixed versions for the vendor's prototype-pollution and ReDoS advisories. [Official installation](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/) · [Prototype pollution advisory](https://cdn.sheetjs.com/advisories/CVE-2023-30533) · [ReDoS advisory](https://cdn.sheetjs.com/advisories/CVE-2024-22363)

## Database, transactions and API contracts

- The isolated test databases apply migrations 0000–0006. Reviewed UUID keys, normalized identity uniqueness, required fields, foreign keys with restricted historical deletes, nonnegative integer inventory, two-decimal numeric prices and totals, generated line totals, singleton revision rows, import generations, mutation request uniqueness, stock movement source constraints and billing history uniqueness by order revision.
- Order and transition status columns are text. Application code enforces the supported statuses and transitions, while the orders table currently checks only that the status is nonblank. Historical customer snapshots can be null in the schema and are captured for current orders. One active item per order/product is enforced at the application layer. Validate legacy values before deciding on stricter constraints or a data migration. Phase 12 introduced no schema changes.
- Order mutations, image changes and import confirmation lock the inventory row first. Existing orders are locked next when applicable. Customer mutations serialize revisions independently. Inventory and customer snapshots use read-only repeatable-read transactions. Billing and acknowledgement use the same lock order and return unchanged inventory revisions.
- Isolated test coverage includes rollback during import, order, customer and billing writes, same-stock contention, duplicate submissions and cancellation, imports racing with create/edit/cancel or image updates, concurrent edits by two users, concurrent snapshot reads and billing racing with edit/cancel. The post-import cancellation workflow tests zero or partial explicit stock restoration and the audit trail. PGlite exercises SQL and application semantics but serializes operations on an embedded connection. Separate Neon connections are required to verify actual row-lock waits, deadlocks and pool behavior.
- API.md lists implemented methods, paths and authentication. Validated static customer version and snapshot routing, pagination and filters, revision ETags and 304 responses, import checksum/stale-preview handling, mutation replay, billing references and invoice snapshots. The test fixture runs HTTP login, preview, confirm, sync, customer and multi-line order operations, billing, billed edit, cancellation, history and invoice. The scale workflow also verifies logout and session rejection. An OpenAPI duplicate was deferred.

## Performance

Import and order writes use set-based SQL. Dashboard and the combined version endpoint each issue one business SELECT plus the authentication SELECT. Catalog and customer snapshots use a fixed number of queries and the audit found no per-record query loop in these flows. Order edits skip rewriting existing order-item rows when their quantity, active state, deduction and deduction generation are unchanged. Search uses literal case-insensitive substrings and can scan rows. Existing indexes support normalized identities, company/activity filtering, customer ordering, order date/status/reference lookups and history joins. Neon plans and network latency remain unmeasured.

The real workbook was 23,247 bytes and its inventory JSON was 68,378 bytes.

One local Node 22.17.1 run used a 211,456-byte synthetic BIFF8 workbook with 2,000 products and a customer fixture with 1,002 active records. Durations are single-run wall-clock measurements. HTTP rows include authentication and serialization. The SQL logger counted executed statements including transaction boundaries where logged.

| Operation | Time (ms) | Logged SQL statements | JSON bytes |
|---|---:|---:|---:|
| Parse and validate workbook | 44.67 | 0 | — |
| Import confirmation transaction | 164.40 | 14 | — |
| Inventory snapshot | 34.23 | 5 | 379,060 |
| Customer snapshot | 17.93 | 4 | 174,328 |
| Combined revision | 5.47 | 2 | — |
| Create order | 14.08 | 13 | — |
| Edit order | 13.99 | 14 | — |
| Dashboard summary | 5.40 | 2 | — |

After collecting customer fixture statistics, local EXPLAIN used `customers_active_name_id_idx` for active customers ordered by lowercase name and ID with a 25-row limit.

## Verification results

| Check | Result |
|---|---|
| Installed dependency tree and lockfile dry run | Passed with `npm ls --all` and offline `npm ci --dry-run`. Fresh registry installation remains unverified. |
| TypeScript | `npm run typecheck` passed |
| Production compilation | `npm run build` passed locally |
| Vitest | 80 executed, 80 passed, 0 failed, 0 skipped across 10 files, including both real-workbook cases |
| Production configuration | Compiled startup rejected missing database URL, JWT secret and frontend origin |
| Dependency audit | Zero production findings and four moderate development package entries |
| Drizzle CLI metadata check | Inconclusive. The host returned `uv_os_get_passwd ENOMEM`; isolated test migrations succeeded. |
| Lint, hosted Neon, Vercel build and browser tests | Unexecuted. There is no configured lint script, dedicated Neon target, approved deployment or frontend to test. |

## Environment and release checks

- Local development uses backend/.env with an explicit development-only Neon pool URL, frontend origin, random JWT secret and optional port/upload limit. Run `npm run dev` from backend. Migration configuration uses the separate direct URL, host and database name described in BACKEND.md.
- Tests inject isolated in-memory PGlite stores and use disposable signing keys. The normal Neon client rejects calls in test mode even if a URL is present. No production records were accessed. A dedicated Neon branch is required for remote integration and concurrent connection tests.
- Production requires a pooled `DATABASE_URL`, a generated `JWT_SECRET` of at least 32 characters, and the exact HTTPS `FRONTEND_ORIGIN`. Access lifetime is fixed at 900 seconds, refresh lifetime at seven days. `STOCK_IMPORT_MAX_BYTES` defaults to 3,500,000 and is capped at 4,000,000. Logging uses platform stdout/stderr with fixed messages; there is no logging level or request payload logging configuration. Keep real environment files and the private ledger out of Git.
- Vercel discovers the default Express export in `src/app.ts` from the backend project root. Only the local runner calls `listen`. The backend uses a warm-instance pool of up to three connections and keeps correctness state in PostgreSQL. Uploads use memory, and migration commands are separate from request handling. [Express on Vercel](https://vercel.com/docs/frameworks/backend/express) · [Neon driver](https://neon.com/docs/serverless/serverless-driver)
- Vercel supports Node 22. The documented standard request and response limit is 4.5 MB, and Pro with Fluid compute defaults to 300 seconds with a configurable maximum of 800 seconds. The application upload and full-snapshot limits fit the standard cap. Hobby is restricted to personal, noncommercial use. Use Pro or another commercial-eligible plan for both project roots. [Node runtimes](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) · [Function limits](https://vercel.com/docs/functions/limitations) · [Hobby terms](https://vercel.com/docs/plans/hobby)

### Production readiness checklist

- [x] Verify the real workbook and generated legacy workbook fixtures without touching production data.
- [x] Verify backend compilation and isolated HTTP and database workflows.
- [ ] Run the suite against a dedicated Neon branch with separate connections and inspect production-like query plans and timings.
- [ ] Review the actual Git index and history for credentials and verify pending migrations through 0006 on the intended target separately.
- [ ] Verify commercial Vercel project configuration, runtime, region, payload envelopes and credentials in an approved environment.
- [ ] Verify intended browser cookies, refresh/logout coordination, IndexedDB lifecycle and mobile/PC PWA behavior.

No deployment or production migration was performed.
