# Maruti Medilife — Technology Stack

Status: implemented application stack. Temporary Neon smoke testing passed. Vercel preview verification remains pending.

## Goal
Installable responsive PWA for a small pharmaceutical distributor (up to two users). Import the daily PharmaCare stock export, browse products, take orders, track billing status and synchronize stock. No public registration.

## Stack
| Layer | Choice |
|---|---|
| Frontend | React, TypeScript, Vite |
| UI | Tailwind CSS, React Router |
| State | TanStack Query for server state; Zustand only for shared client state |
| Backend | Node.js LTS, Express, TypeScript |
| Database | Neon PostgreSQL, Drizzle ORM and migrations |
| Validation | Zod |
| Excel | SheetJS CE from its official distribution; pin a maintained version supporting legacy XLS |
| Auth | Bearer JWTs, bcrypt password hashes, rotating refresh tokens in production Secure HttpOnly cookies, PostgreSQL session and rate-limit state, origin and CSRF header checks |
| Local storage | IndexedDB via Dexie |
| PWA | vite-plugin-pwa |
| Testing | Vitest, Supertest, Playwright |
| Tooling | npm, ESLint, Prettier, Git, VS Code, Codex |
| Deployment | Vercel for frontend/API, Neon for database; verify commercial-use plan eligibility before production |

## Architecture rules
- Keep frontend and backend separate; use REST under /api/v1. Configure CORS using the frontend origin for each environment.
- PostgreSQL is authoritative. Use a pooled Neon connection and a transaction-capable driver for order and import mutations. Never expose DATABASE_URL to the browser.
- Store money as PostgreSQL numeric, not floating point. Use database constraints and transactions to prevent overselling. Use idempotency keys for retried writes.
- Cache inventory and customer data in IndexedDB. Fetch inventory changes after imports and orders. PostgreSQL validates stock and prices live for online-only order mutations.
- ProductLedger.XLS is the only external inventory source. The workbook layout is fixed and companies and products are dynamic. Validate the actual ProductLedger.XLS before defining column mappings or identity keys. Never hard-code company/product lists. Stage and validate imports before applying changes atomically; do not delete historical order references. Soft-delete missing entries after confirming a complete snapshot and reactivate returning entries. The owner reconciles pending orders before import.
- Serve approved public product photos from ImageKit and keep managed URL, file ID and version in PostgreSQL. Phase 25B.1 uses backend-only `@imagekit/nodejs` 7.15.0 and Sharp 0.35.6 for full WebP validation. The planned Workbox image cache remains separate from IndexedDB. Preserve legacy relative paths during rollout.
- Provision up to two active users through the local CLI. All authenticated users have equal application access. Keep credentials out of Git.
- Mobile dashboard: total bills, pending billing, billed. Desktop dashboard: no recent orders. Use approved Figma screens and mobile bottom navigation. Order status must be tracked; exact transitions to be confirmed.
- Use current compatible stable dependencies and commit lockfiles. Avoid adding libraries without a clear need.

## Implementation order
1. Inspect the actual Excel and write requirements, database and import specifications.
2. Scaffold backend, migrations, auth, import and inventory APIs, transactional orders and tests.
3. Implement frontend from approved Figma designs.
4. Add PWA installation, cache synchronization and deployment checks.

## Open decisions
Stable product identity for renames, dedicated billing and invoice numbering, image hosting, and production hosting plan remain open.

## Vercel Functions

Deploy frontend and backend as separate Vercel projects from the same GitHub repository, each with its own root. Use the Express preset for the backend root. Vercel discovers the default export in backend/src/app.ts and Express routes /api/v1. Only the local runner starts a listener. Verify both entry points.

Use Node.js 22 and Drizzle with the WebSocket Pool from @neondatabase/serverless for interactive PostgreSQL transactions. Reuse a bounded pool in warm Node.js instances. Run migrations separately from requests and startup. Keep inventory consistency and staging in PostgreSQL.

Configure CORS through FRONTEND_ORIGIN. Keep JWT and database secrets on the backend and store authentication state in PostgreSQL. Avoid persistent files, in-memory sessions, permanent workers and setInterval. Parse ProductLedger.XLS from a bounded in-memory buffer below Vercel's default 4.5 MB payload limit, allowing for multipart overhead. Use bulk SQL operations and IndexedDB catalog synchronization to limit database and API calls. Keep function execution time low.

[Express on Vercel](https://vercel.com/docs/frameworks/backend/express) | [Function limits](https://vercel.com/docs/functions/limitations) | [Neon serverless driver](https://neon.com/docs/serverless/serverless-driver)

## Phase 13 frontend stack

The frontend uses React Router, TanStack Query, Zustand, Dexie, Axios, Tailwind CSS, Zod, Lucide React and the Vite PWA plugin. React Hook Form powers the implemented application forms. Node.js 22.13+ in the 22.x line, npm, TypeScript strict mode and ESLint support local development. See FRONTEND.md for commands. Deployment of both applications is postponed.
