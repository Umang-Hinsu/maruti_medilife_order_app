# AGENTS.md — Maruti Medilife

Read `docs/TECH_STACK.md` before modifying code. Read relevant specifications under `docs/` as they are added. User-approved requirements override proposed defaults.

## Working rules
- Develop backend first, then frontend. Do not scaffold both without approval of the current stage.
- Inspect existing files before changing them; preserve user work and approved Figma designs.
- Use TypeScript, Express, React and Neon PostgreSQL as specified. Keep secrets in environment variables and provide `.env.example` with placeholders only.
- Never guess Excel columns, product identity keys, billing rules or stock reconciliation. Inspect the real export and ask for clarification where needed.
- Validate inputs, use migrations and database transactions, enforce authorization and prevent negative stock and duplicate order submissions.
- Keep implementation simple for two users. Avoid unnecessary services or dependencies.
- Run relevant tests, lint and type checks after changes. Report changed files, test results, assumptions and blockers. Do not claim tests passed if not run.
- Do not deploy, execute destructive migrations, or overwrite production inventory without explicit approval.

## Vercel serverless requirements

- Deploy frontend and backend as separate Vercel projects from the same GitHub repository. Use Express and TypeScript on the Node.js Functions runtime, export the Express app separately, and call listen only in the local runner.
- Use Drizzle with a transaction-capable Neon serverless pool. Reuse clients in warm Node.js instances where supported. Coordinate inventory in PostgreSQL, and run migrations separately from request handling and function initialization.
- Use JWT access tokens, PostgreSQL-backed refresh sessions and login rate limits, and an environment-configured CORS origin. Keep database and JWT secrets on the backend.
- Parse uploads from bounded in-memory buffers within Vercel request limits. Use bulk database operations. Avoid dependence on persistent function memory, local files, in-memory sessions, permanent workers, or setInterval.
- Use IndexedDB to reduce catalog requests. Verify local and Vercel compatibility and keep function runtime and database usage efficient.

## Documentation roadmap
Create REQUIREMENTS.md, ARCHITECTURE.md, DATABASE.md, EXCEL_IMPORT.md, BACKEND.md and API.md before implementing their respective backend features. Add FRONTEND.md, PWA.md and DEPLOYMENT.md at later stages. Keep docs synchronized with approved decisions.

## Authentication rules

- Manually provision up to two active users. Public signup is disabled.
- All authenticated users have equal access. The application has no roles or role-based permissions.
- The owner's manual pending-order reconciliation remains a business responsibility.


## Final Inventory Rules

- `ProductLedger.XLS` is the only external inventory data source.
- Excel structure is fixed; companies and products are dynamic.
- Do not implement batch or expiry management.
- Manage inventory at the product level.
- Automatically discover new companies and products during import.
- Update closing stock and MRP for existing products.
- Use soft deletion for missing companies and products after confirming a complete, valid snapshot.
- Reactivate previously removed products when they reappear.
- Preserve product IDs, image paths and historical orders.
- Never hard-code company names, product names or counts.
- Use PostgreSQL transactions for inventory updates.
- Synchronize IndexedDB after successful inventory changes.
- Do not require code changes or database migrations when companies or products are added or removed.
- The owner reconciles pending orders in PharmaCare before importing. The import applies closing stock as exported and performs no automatic reconciliation or order status changes.
- These rules supersede previous batch-related requirements in all project documentation.

## Order rules

- Order creation, editing, cancellation and reconciliation require a live API call. Use IndexedDB for inventory and customer caches only.
- Deduct stock on confirmation and price each line as quantity × MRP. Pending and billed orders may be edited or cancelled. Billed changes require external reconciliation.
- Lock the inventory revision row first for stock mutations. Store mutation idempotency results in PostgreSQL.
- Track confirmed imports separately from inventory revision. Require an explicit, audited decision before restoring ambiguous deductions from before the latest import.
- Record billed and reopened transitions with actor, timestamp, revision and billing reference. These transitions leave stock alone. Use the cancellation API for stock restoration.
- PharmaCare handles external billing. Application order documents identify themselves separately. An authenticated user must acknowledge completed external reconciliation before clearing its flag.

## Customer rules

- Party Name is required and Address is optional. These are the only customer input fields.
- Customer creation and synchronization work independently of inventory imports. Preserve customer IDs and historical order snapshots.

## Dashboard rules

- The mobile home displays Total Bills, Pending Billing and Billed. The PC dashboard uses the same summary and excludes recent orders.
- Count pending and billed orders across both users, excluding cancelled orders. Filter by order creation date using Asia/Kolkata calendar boundaries.
- Fetch on dashboard open and invalidate the frontend summary after successful order creation, cancellation or billing status changes.

## Cache synchronization rules

- Keep separate persistent inventory and customer revisions. Verify cache freshness with the combined version endpoint and download only missing or changed snapshots.
- Keep snapshot installs and delta revision checks atomic in IndexedDB. Discard older responses and clear account-scoped caches and auth state across tabs on logout.
- Use IndexedDB for inventory and customers. Online order and billing operations always use the API.

## Frontend stage

- Printable order documents and PWA installation are implemented. Phase 25 verifies the integrated system with isolated data. See docs/INTEGRATION_TEST_REPORT.md and docs/PRODUCTION_READINESS.md.
- Use the implemented backend API as the integration reference. Run the frontend against the local backend before deploying either Vercel project.
- Apply approved Figma designs and icons when available. Keep unfinished feature routes minimal. See docs/FRONTEND.md and docs/PWA.md.


## UI Design References

All approved UI design references are located in docs/design/.

- Mobile screen references: docs/design/mobile/
- Desktop screen references: docs/design/desktop/
- Branding and assets: docs/design/assets/
- Design specifications: docs/design/DESIGN.md

Before implementing or modifying any frontend screen, inspect the corresponding design reference.

Follow the reference images for colors, backgrounds, typography, spacing, icons, navigation, component placement and responsive behavior.

Do not use generic black-background layouts or plain text placeholders for completed screens.

Do not introduce a different visual theme without approval.

Use shared design tokens and reusable components to maintain visual consistency.

Preserve existing authentication, API integration, IndexedDB synchronization and business logic when redesigning the frontend.

If a design reference is missing or unclear, report it instead of inventing a replacement design.

## PWA rules

- Preserve the approved app icon source. Regenerate derivatives with `npm run generate:icons` from `frontend/`.
- Precache the public shell only. Keep service worker caches free of authenticated API responses, documents and uploads. Never queue offline mutations.
- Keep update activation user-initiated while the app is open. Protect dirty forms and unresolved writes. Preserve IndexedDB on update and retain the existing cross-tab logout policy.
