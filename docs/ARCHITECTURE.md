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
