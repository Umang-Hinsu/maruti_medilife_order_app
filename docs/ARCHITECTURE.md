# Maruti Medilife — Architecture

## Final inventory decisions (override earlier documents)
- ProductLedger.XLS is the sole external inventory source. Fixed layout, dynamic companies and products.
- No batch or expiry management. Owner reconciles pending orders with PharmaCare before importing. Do not automatically subtract pending orders from imported closing stock or change order statuses on import.
- Preserve historical orders and image paths; deactivate missing products/companies only after validating a complete snapshot. Reactivate returning records.

## Components
React + TypeScript + Vite + Tailwind PWA -> Express TypeScript REST API -> Drizzle -> Neon PostgreSQL. IndexedDB/Dexie caches inventory; TanStack Query manages server state. Database is authoritative. Never expose database credentials to frontend.

## Data flow
An authenticated user uploads XLS for preview, then resubmits the same file with the checksum, revision and request UUID after the owner reconciles pending orders. Confirmation reparses the workbook, locks the inventory revision row and applies bulk changes in one transaction. Only catalog or stock changes advance the revision. Order mutations acquire the same inventory lock before touching stock. Clients can use the returned revision to refresh IndexedDB when the frontend is implemented. Product identity uses normalized company, product name and packing. Renames require explicit mapping to retain IDs.

The salesperson browses the cached inventory and customer lists. Order confirmation, editing, cancellation and reconciliation use the live API. PostgreSQL validates stock and MRP and commits stock changes, historical snapshots and mutation results atomically. All stock writers take the inventory lock first. The separate import generation distinguishes current deductions from historical quantities that may be reflected in the latest export.

Billing changes reuse order revisions, persistent mutation idempotency and the inventory-then-order lock order. They update order metadata and audit records while inventory stays unchanged. Cancellation reuses the stock reconciliation transaction. PharmaCare remains responsible for external invoices. The structured order document reads stored order snapshots.

The dashboard reads current order statuses using a single PostgreSQL conditional aggregate across both users. Date filters use order creation instants and Asia/Kolkata calendar boundaries. The future frontend shares a TanStack Query cache across dashboard views and invalidates it after successful mutations that can affect the counts.

## Deployment
Verify commercial hosting plan eligibility before production. Manually provision up to two active users. Public signup is disabled. All authenticated users have equal application access. Manual stock reconciliation remains the owner's business responsibility.

## Authentication

The Express API signs short-lived bearer JWTs. PostgreSQL stores hashed refresh tokens, revocation and login counters. Protected requests check both JWT validity and the current active user and session. Cookie-based authentication routes validate the exact frontend origin and require a custom CSRF header.

## IndexedDB inventory synchronization

On app open, the client checks combined inventory and customer revisions. Each missing or changed dataset gets a snapshot download and atomic IndexedDB replacement using the revision from the snapshot. Search and filters operate locally after that. Protected snapshots use private cache headers and ETag revalidation. PostgreSQL reads each revision and its rows in the same repeatable-read transaction. Image updates, orders and imports serialize through the inventory revision row. Customer mutations use their own revision row. SYNC.md defines the future Dexie schema and session-scoped caching rules.

## Vercel Functions

Deploy frontend and backend as separate Vercel projects from the same GitHub repository, each with its own root. Use the Express preset for the backend root. Vercel discovers the default export in backend/src/app.ts and Express routes /api/v1. Only the local runner starts a listener. Verify both entry points.

Use Node.js 22 and Drizzle with the WebSocket Pool from @neondatabase/serverless for interactive PostgreSQL transactions. Reuse a bounded pool in warm Node.js instances. Run migrations separately from requests and startup. Keep inventory consistency and staging in PostgreSQL.

Configure CORS through FRONTEND_ORIGIN. Keep JWT and database secrets on the backend and persist session state in PostgreSQL. Avoid persistent files, in-memory sessions, permanent workers and setInterval. Parse ProductLedger.XLS from a bounded in-memory buffer below Vercel's default 4.5 MB payload limit, allowing for multipart overhead. Use bulk SQL operations and IndexedDB catalog synchronization to limit database and API calls. Keep function execution time low.

[Express on Vercel](https://vercel.com/docs/frameworks/backend/express) | [Function limits](https://vercel.com/docs/functions/limitations) | [Neon serverless driver](https://neon.com/docs/serverless/serverless-driver)

## Phase 13 implementation

The React entry point mounts the query provider and router. Session gates use Zustand, an access token in memory, and the existing refresh-cookie and bearer endpoints. Axios talks to the Express API through Vite's local proxy or an environment-provided API base URL. Dexie defines versioned inventory and customer tables and separate cache metadata. Authenticated routes share one responsive layout. See [FRONTEND.md](FRONTEND.md), [SYNC.md](SYNC.md) and [PWA.md](PWA.md). Deployment requires explicit approval.

## Phase 14 authentication

The login form uses the existing cookie client, validates input with React Hook Form and Zod, and opens an authenticated session from the login response. Bootstrap rotates the refresh cookie and verifies identity through the bearer profile endpoint. The route gate hides protected elements during verification and accepts return destinations only for known internal routes. Logout clears query and IndexedDB caches, invalidates in-flight bearer responses and notifies same-origin tabs. See FRONTEND_AUTH.md.

## Phase 15 responsive application shell

One nested AppLayout is mounted below the authentication guard and persists across business routes. Shared navigation configuration feeds the desktop sidebar and the mobile bottom bar, including a More panel. Navigation uses React Router route matching and does not initiate data requests. CSS switches navigation at 64rem and applies device safe areas. The account menu, connection banner and shared page primitives use the existing auth and API state.

The protected `/sync` page reads validated IndexedDB metadata and the latest session revision-check outcome from the existing synchronization service. It makes no backend requests on mount. Its manual refresh uses the same version check, deduplication, dataset recovery and atomic commits as automatic synchronization. Browser reachability and server reachability are shown separately. The Product images panel reads actual Cache Storage entries and its thumbnail queue uses the existing worker.

## Phase 16 authenticated cache synchronization

On verified authentication, the app checks the combined backend revision endpoint and replaces only the missing or stale dataset in Dexie. Revision checks, snapshot replacements and partial mutation updates are transactional. The account owner epoch, browser abort signals and tab notifications prevent delayed requests from crossing session boundaries. See SYNC.md for the data fields, request counts and local prefix queries.

## Phase 17 dashboard

The protected home route lazy-loads the dashboard feature. One account-scoped TanStack Query stores the API summary in memory. Browser focus and reconnect revalidate stale totals, and successful order confirmation, cancellation, billing status and cancellation reconciliation invalidate the query. Login and logout already isolate the query cache. Dashboard navigation does not load order lists or trigger inventory snapshots.

## Phase 18 product browsing

The lazy product route shares one data flow across desktop and mobile. Dexie metadata changes trigger owner-scoped local reads. The frontend resolves legacy paths against its configured static base and managed variants from the versioned inventory metadata. The Express API validates and sends bytes directly to ImageKit. Neon stores image metadata and a durable operation journal, while IndexedDB stores the product reference, version and timestamp. Phase 25B.3 imports an exact-endpoint Cache First handler into the existing Workbox worker. Separate stable Cache Storage caches hold validated thumbnails and on-demand full-size variants. Product reads and Excel imports make no provider calls. See [Image management](IMAGE_MANAGEMENT.md).

## Phase 19 customers

The lazy Customers route uses Dexie for active lists and TanStack Query for details and inactive pages. Mutations pass through Axios and the existing revision-aware customer delta application. Details, warnings and form errors use the backend response. The customer selector shares the local search path and provides the UUID needed by future order forms.

## Phase 20 orders

The lazy order route group uses the existing Axios client and in-memory account-scoped order queries. The draft snapshots existing order revision and item prices. It uses exact integer-paise preview arithmetic and submits only backend-supported fields. An uncertain submission retains its exact request in memory. Stock restoration ambiguity enters the existing audited backend workflow. Historical order details remain server-sourced, and confirmed mutations reuse the inventory revision delta and dashboard invalidation services.

## Phase 21 billing and history

Billing and Order History share account-scoped list query keys containing API filters and pagination. The detail screen loads transition history only when opened. Status and acknowledgement mutations reuse the Phase 20 submission lifecycle, expected revision and idempotent recovery. The backend remains authoritative for external references and audit records. Status changes invalidate dashboard counts without touching inventory.

## Phase 22 import interface

The lazy import route uploads through the existing authenticated Axios client. Preview state is bound to the selected File and carries the backend checksum and revision. Confirmation uses the backend's persistent idempotency contract. Paginated history and details use account-scoped in-memory queries. Confirmed imports feed the existing inventory snapshot recovery path and keep backend success distinct from cache refresh.

## Phase 23 order documents

The lazy protected document route reads the existing invoice-data endpoint. Its response includes the order revision and reconciliation flag from the same snapshot. TanStack Query tracks the document by account and order ID, and committed order mutations invalidate that document. Browser-native print renders an A4 layout from the preview without a PDF storage or generation service.

## Production PWA

Vite PWA generates one Workbox service worker and a stable root-scoped manifest. The worker precaches only the versioned frontend shell and public icons. Supported frontend page paths are allowed for offline navigation and Vercel deep links. The authenticated Express API and document payloads stay on the network. See [PWA.md](PWA.md) and [DEPLOYMENT.md](DEPLOYMENT.md).

## Integration fixtures

Browser integration uses the built Express application with injected stores and a migrated PGlite database. The production database factory is guarded in test mode. Refer to [Production readiness](PRODUCTION_READINESS.md) for hosted verification.
