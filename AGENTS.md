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
- Use the PostgreSQL `order_number_seq` default for new order numbers. Keep UUIDs for routes and relationships. Preserve issued numbers and allow gaps from failed transactions.
- Track confirmed imports separately from inventory revision. Require an explicit, audited decision before restoring ambiguous deductions from before the latest import.
- Record billed and reopened transitions with actor, timestamp, revision and billing reference. These transitions leave stock alone. Use the cancellation API for stock restoration.
- PharmaCare handles external billing. Application order documents identify themselves separately. An authenticated user must acknowledge completed external reconciliation before clearing its flag.
- Order entry searches active customers by Party Name in IndexedDB. Create customers from Customers and retain the historical customer snapshot on order edits.
- Confirm local line changes through the quantity dialog. Merge repeated products by UUID and keep existing order item MRP snapshots. Review synchronized changes before confirming. Only the backend can authorize stock deductions and cross-import restorations.
- Keep mobile order cards and desktop table rows focused on opening Order Details. Keep reconciliation visible, load status history on demand, and reuse the existing online billing and cancellation flows.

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
- Put catalog synchronization status and manual refresh on the protected `/sync` screen. Keep operational warnings and import-specific results visible where they occur. Add Data synchronization to mobile More and the desktop sidebar. Keep PWA installation in Account.
- Keep manual image downloads and image cache clearing separate from inventory and customer refresh. See docs/IMAGE_MANAGEMENT.md.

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

## Product images

- Phase 25B.1 adds backend-only ImageKit storage helpers and product metadata. Preserve legacy paths and keep provider IDs and credentials out of client responses. Keep image mutations online and use a persistent mutation ID, expected image version and a durable cleanup journal. Keep persistent image files in the dedicated PWA caches.
- Require a decoded, still WebP of at most 300 KB and 1200 × 1200 pixels for managed upload. Use server-generated immutable paths and verify managed ownership before deleting by file ID.

- Product list and details use the verified IndexedDB inventory cache. Keep image viewing separate from details navigation and catalog fields read-only.
- Preview and compress one JPG, JPEG, PNG or WebP up to 5 MB in memory. Require explicit submission and confirmation for replacement or removal. Preserve the legacy path endpoint for legacy references.
- Use the existing Workbox service worker for approved public ImageKit image caching. Preserve compatible image caches across inventory updates and app releases. Clear image caches at logout until the owner approves retention. See docs/IMAGE_MANAGEMENT.md.

## Release approval gate

- Verify existing production project IDs, roots, URLs and plan, Neon target and migration journal, recovery point and hosted environment before a production release.
- Keep regression mutations on disposable databases and mocked or separately authorized isolated image storage. Production smoke tests use existing records and read-only business flows.
- Obtain explicit approval before production migrations, any push that triggers production deployments, or backend and frontend deployment. Use the ordered sequence in docs/PRODUCTION_READINESS.md.

## Phase 25D maintenance

- Keep the six approved customer columns and preserve historical customer names and addresses in orders.
- Reset the order sequence only inside the approved testing-data reset after deleting orders. Advance inventory and customer revisions and preserve authentication and migration records.
- Verify recovery and coordinate backend cutover before applying destructive schema changes. Treat cloud asset deletion as a separate operation.
