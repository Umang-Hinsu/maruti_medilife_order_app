# Maruti Medilife — Backend implementation

Read AGENTS.md, REQUIREMENTS.md, TECH_STACK.md, EXCEL_IMPORT.md, DATABASE.md and ARCHITECTURE.md. Follow the final product-level inventory rules in ARCHITECTURE.md.

## Proposed layout
```text
backend/
  src/
    app.ts
    config/
    db/schema/
    middleware/
    modules/auth/
    modules/companies/
    modules/products/
    modules/imports/
    modules/customers/
    modules/orders/
    modules/dashboard/
    modules/inventory/
    utils/
  local/main.ts
  drizzle/
  tests/
  .env.example
  drizzle.config.ts
  package.json
  tsconfig.json
```

## Implementation order
1. Initialize Express, TypeScript, tests, environment validation and health endpoint. Separate app creation from local listen; serverless entry must not listen.
2. Configure pooled Neon connection and Drizzle migrations. Use numeric for money, integer quantities where supported by the source, foreign keys and unique normalized product identity. No batch table. Preserve order snapshots.
3. Implement manual provisioning, bcrypt, JWT access tokens, persistent refresh rotation and login throttling. All authenticated users have equal access. Keep passwords, tokens and secrets out of logs.
4. Phase 6 implements catalog search and pagination, image path updates, inventory version and full snapshot.
5. Phases 4 and 5 implement bounded in-memory XLS parsing, read-only preview, transactional confirmation and import history. Run the separate Phase 5 migration before enabling confirmation.
6. Phases 7 and 8 implement customer management and online order transactions. Apply the customer and order migrations before enabling these routes.
7. Phase 10 implements the authenticated dashboard summary for mobile and PC.
8. Test malformed imports, new/removed/returning companies/products, price changes, preserved images, duplicate import retries, concurrent orders/imports, authorization and rollback.

## Environment
DATABASE_URL, JWT_SECRET, FRONTEND_ORIGIN, NODE_ENV, PORT (local only). Provide placeholders in .env.example. Use restricted CORS and bounded upload size. Validate all input with Zod. Do not persist uploads on serverless filesystem. Keep schema migrations out of request handlers.

## Agent gate
Phase 11 delivers inventory and customer cache contracts. Obtain approval before frontend work. The owner reconciles pending orders before import.

## Dashboard summary

One PostgreSQL conditional aggregate reads the eligible orders directly. The endpoint makes one summary query plus the existing authenticated-session lookup on a valid authenticated request. It reuses the existing order status and creation-date indexes. No schema or migration changes are needed.

Both dashboards use GET /api/v1/dashboard/summary. Fetch when the dashboard opens and reuse the TanStack Query result across screen switches. Invalidate it after successful order creation, cancellation or billing status changes. Display loading and error states. The mobile home shows Total Bills, Pending Billing and Billed, and the PC dashboard excludes recent orders. Periodic polling is unnecessary.

## Billing status

Apply `0005_billing_status.sql` and any earlier pending migrations separately before enabling this phase. Mark billed after external PharmaCare billing, and reopen when the order needs billing review. A billed line or quantity change, or cancellation of a billed order, sets the external reconciliation flag. A notes-only edit leaves the flag as it was. After the external work is complete, submit the authenticated acknowledgement with a reason and expected order revision. Imports leave billing metadata and flags alone.

Billing and acknowledgement serialize with edits and cancellations by locking inventory state followed by the order row. They reuse the successful mutation store and commit status history atomically. Invoice data is assembled from the same consistent order snapshot as order detail.

## Online order synchronization

Use cached inventory and customers for browsing and selection. Disable repeated confirmation clicks while a live order request is in flight. Keep an interrupted form in memory while it is open and allow an explicit retry with the original mutation ID. Keep IndexedDB for customer and inventory data. Order forms and mutations stay out of persistent caches and Background Sync.

Apply affected stock quantities to IndexedDB only when the local revision matches the mutation's previous inventory revision. If it already matches the returned revision, the result may be a replay and no update is needed. Otherwise refresh inventory by snapshot. The order API checks actual stock and prices in PostgreSQL regardless of the cache.

## Customer synchronization

Apply pending migrations including `0006_customer_sync_revision.sql` through the standalone migration command. Check /api/v1/sync/version to compare customer and inventory revisions independently. Fetch the active customer snapshot when its revision changed or the local cache is missing. On successful customer writes, apply the returned row or removal only when the local customer revision matches the response's previous revision. Fetch address and GSTIN from the detail endpoint when needed. See SYNC.md for query counts, measured response sizes and multi-tab handling.

## Catalog synchronization

Check /api/v1/sync/version when the app opens. Download /api/v1/inventory/snapshot on a missing cache or changed revision and atomically replace IndexedDB data using the revision returned with the snapshot. Search and browse locally thereafter. The API reads the revision before bulk catalog queries so a matching ETag skips the catalog reads.

Snapshot JSON is capped at 4,000,000 UTF-8 bytes, below Vercel's 4.5 MB buffered response limit. If the catalog outgrows it, introduce cursor-based pages pinned to a specific revision. Reject pages requested against a changed revision, discard partial client downloads, and swap IndexedDB only after all pages for one revision arrive. [Vercel Function limits](https://vercel.com/docs/functions/limitations)

## Stock import preview

POST /api/v1/stock-imports/preview uses bearer authentication and accepts multipart/form-data with one file field named file. The upload stays in memory. STOCK_IMPORT_MAX_BYTES defaults to 3,500,000 bytes and may be set up to 4,000,000 bytes. The request length check reserves 65,536 bytes for multipart overhead below Vercel's default 4.5 MB limit. The backend uses the default limit without relying on the 20 MiB public beta. Vercel also enforces its own request limit. [Vercel Function limits](https://vercel.com/docs/functions/limitations)

The preview uses SheetJS CE from the official CDN, validates the fixed workbook layout, and reads inventory revision and catalog data in a read-only repeatable-read PostgreSQL transaction. It persists no preview artifacts. See EXCEL_IMPORT.md for the source layout and API.md for the response contract.

Confirmation shares the upload limit, parser, validator and catalog matching code. It reparses the uploaded bytes before opening a transaction. The transaction locks the revision row first and uses bulk SQL for catalog changes and movement records. Import history is read from PostgreSQL with bounded pagination.

## Authentication setup

Configure DATABASE_URL for runtime and provisioning, JWT_SECRET as an independently generated random secret of at least 32 characters, and FRONTEND_ORIGIN as the exact frontend origin for each Vercel environment. Use backend-only variables and keep the migration connection separate.

From backend/, run `npm run user:create -- <username>` in an interactive terminal. Enter and confirm the password at the hidden prompts. Passwords for new users require at least 12 characters and at most 72 UTF-8 bytes. Usernames are case-sensitive and unique. The CLI serializes provisioning and enforces a two-active-user limit.

To replace an existing user's password, run `npm run user:create -- <username> --reset-password`. The command generates a bcrypt hash and revokes existing refresh sessions in the same transaction. Confirm that `DATABASE_URL` points to the intended database before running either command.

Production refresh cookies are Secure, HttpOnly, host-only and partitioned for cross-site use where supported. Local HTTP development uses a separate Lax cookie. Verify cookie behavior in the intended browsers and Vercel domain setup before release.

## Vercel Functions

Deploy frontend and backend as separate Vercel projects from the same GitHub repository, each with its own root. Use the Express preset for the backend root. Vercel discovers the default export in backend/src/app.ts and Express routes /api/v1. Only the local runner starts a listener. Verify both entry points.

Use Node.js 22 and Drizzle with the WebSocket Pool from @neondatabase/serverless for interactive PostgreSQL transactions. Reuse a bounded pool in warm Node.js instances. Run migrations separately from requests and startup. Keep inventory consistency and staging in PostgreSQL.

Configure CORS through FRONTEND_ORIGIN. Keep JWT and database secrets on the backend and authentication state in PostgreSQL. Avoid persistent files, in-memory sessions, permanent workers and setInterval. Parse ProductLedger.XLS from a bounded in-memory buffer below Vercel's default 4.5 MB payload limit, allowing for multipart overhead. Use bulk SQL operations and IndexedDB catalog synchronization to limit database and API calls. Keep function execution time low.

[Express on Vercel](https://vercel.com/docs/frameworks/backend/express) | [Function limits](https://vercel.com/docs/functions/limitations) | [Neon serverless driver](https://neon.com/docs/serverless/serverless-driver)

From backend/, run npm ci and npm run dev. For the compiled server, run npm run build followed by npm start. Optionally copy .env.example to .env for local overrides. Run npm run typecheck and npm test. GET /api/v1/health reports process liveness and needs no database connection. Database access requires DATABASE_URL. Verify the health route on an approved Vercel preview before release.

## Phase 25 verification

The compiled Express application and local production-mode startup were verified on loopback. A production-mode Express smoke test used temporary Neon for migrations, pooled authentication and a two-user stock race. The deployed Vercel runtime still requires verification. See [Integration test report](INTEGRATION_TEST_REPORT.md).

## Sequential order numbers

Apply migration `0008_sequential_order_numbers.sql` separately. The existing order insert obtains its number from the PostgreSQL column default inside the stock transaction, after checking idempotency and validating the order. A committed replay returns its recorded UUID and order number without another allocation or stock deduction. PostgreSQL coordinates concurrent allocations across connections and retains a consumed sequence value if the order transaction rolls back. Edits, cancellation, billing, history and printing reuse the stored number.

## Product image infrastructure

Phase 25B.1 adds an optional ImageKit service and Sharp WebP validation. The service creates the client lazily, consumes buffers and normalizes provider authentication, quota, timeout, rate-limit, upload and deletion failures. It verifies the provider's immutable path before deleting by file ID. A provider 404 counts as an already missing file. The legacy authenticated path endpoint retains relative-path compatibility and refuses managed rows and reserved managed paths. Phase 25B.2 exposes authenticated multipart POST and JSON DELETE image routes. The durable journal records the upload path before contacting ImageKit, commits assignment and revision changes together and retains deletion work for bounded retries. See [Image management](IMAGE_MANAGEMENT.md).

## Phase 25D business reset

The maintenance runner locks inventory and customer revisions and deletes testing records in explicit foreign-key order in one transaction. It advances both revisions and restarts the order-number sequence after removing orders. Authentication data is preserved. The runner stops on pending image operations or cleanup records and records assigned provider file references in a private manifest.
