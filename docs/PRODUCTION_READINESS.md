# Phase 25C production readiness

**NOT READY FOR PRODUCTION**

Review date 1 December 2026, Asia/Kolkata. The candidate starts from Git commit `508a93c` and includes the reviewed Phase 25 changes. Production work requires separate approval and verified targets.

| Requirement | Status | Evidence or blocker |
| --- | --- | --- |
| Authentication, dashboard and protected navigation | PASS | Local browser and isolated API coverage includes token expiry, refresh rotation, logout across tabs, rate limiting, CORS and CSRF. The secure cookie contract is covered locally. |
| Product details, thumbnails and viewer (25A.1) | PASS | Local inventory and layout checks cover search, company filtering, zero stock, details and viewer interactions. |
| Inactive customer restoration (25A.2) | PASS | Local browser tests cover responsive restore controls, lifecycle, failure, duplicates and cache updates. |
| Customer picker and quantity dialog (25A.3) | PASS | Local tests cover search, inactive customer handling and authoritative quantity validation. |
| Sequential order numbers (25A.4) | PASS | Disposable PostgreSQL exercises the sequence, races, replay and compatibility with legacy numbers and UUID URLs. |
| Orders, billing and print (25A.5) | PASS | Local tests exercise edit, cancellation, valuation, reconciliation, dashboard counts, billing transitions and multi-page PDF output. |
| Centralized synchronization and offline guards (25A.6) | PASS | Tests cover snapshots, ETags, delta application, stale responses, cross-tab logout and protected offline browsing. |
| Workbook validation and isolated confirmation | PASS | The private workbook passed read-only validation. Synthetic confirmations run in disposable PostgreSQL. |
| ImageKit integration and mutations (25B.1–25B.2) | PASS | Mocked provider checks exercise managed paths, validation, retries, races, cleanup and independent revision updates. |
| Image cache and update guards (25B.3) | PASS | Production-build worker checks use an isolated HTTPS image origin. They cover network counts, validity, expiry, limits, race handling and browser restart. |
| Responsive and accessibility checks | PASS | Automated desktop, tablet and mobile viewport checks and keyboard flows. |
| Physical phone, installed mobile PWA and printing | NOT RUN | No physical devices were available for this phase. |
| Dependency and secret checks | PASS | Production-only npm audits found zero advisories. Full audits report moderate development-tooling findings. See the integration report for the scoped credential scan. |
| Production Neon migration journal and recovery | BLOCKED | The production project, branch and database identity have not been verified. The local runtime connection is treated as an unknown target. |
| Existing Vercel projects and production authentication | BLOCKED | No local project link or Vercel account access was available. Confirm both IDs, domains, root directories, runtime, environment and prior deployments in the existing team. |
| Live ImageKit upload, deletion and CORS | BLOCKED | Required local ImageKit settings are absent. Test only in a separately authorized isolated provider folder. |
| Commercial hosting eligibility | BLOCKED | Confirm the existing Vercel team is on Pro or Enterprise. Hobby is restricted to non-commercial use. Check the existing Neon plan, restore window, storage, transfer and compute allowances. [Vercel terms](https://vercel.com/legal/terms) · [Neon pricing](https://neon.com/pricing) |
| Production deployment and smoke testing | NOT RUN | Approval checkpoint remains in effect. |

## Required settings

| Scope | Settings |
| --- | --- |
| Existing backend project, root `backend/` | `DATABASE_URL`, `JWT_SECRET`, exact HTTPS `FRONTEND_ORIGIN`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`. Optional `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_TIMEOUT_MS` and `STOCK_IMPORT_MAX_BYTES`. Node.js 22 and the Express entry point are declared by the source project. |
| Existing frontend project, root `frontend/` | `VITE_API_BASE_URL` ending in `/api/v1` and approved public `VITE_IMAGEKIT_URL_ENDPOINT`. Set `VITE_PRODUCT_IMAGE_BASE_URL` where legacy image delivery requires it. Frontend settings contain no private credentials. |
| Separate migration runner | `DATABASE_MIGRATION_URL`, `DATABASE_MIGRATION_HOST`, `DATABASE_MIGRATION_NAME` for the verified direct TLS Neon target. |

The local backend has runtime database, JWT and origin settings. Its database classification is unknown. Local `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT` and frontend `VITE_IMAGEKIT_URL_ENDPOINT` are absent. These observations do not establish any hosted environment values.

Vercel documents a 4.5 MB request-body ceiling. Application defaults cap workbook file bytes at 3,500,000 and compressed image bytes at 300,000. The browser workbook smoke test measures actual multipart overhead against the isolated Express fixture. Validate the deployed serverless parser and Sharp's Linux package on the authorized preview. [Vercel function limits](https://vercel.com/docs/functions/limitations)

## Migration and recovery

The checked-in Drizzle chain is `0000`–`0010`. Its actual pending production subset is unknown. Review the hosted migration journal before choosing a migration run. `0008` creates and seeds the order-number sequence and briefly locks orders. `0009` adds image metadata and constraints while preserving legacy paths. `0010` adds the image mutation and cleanup journal. Earlier migrations cover inventory and customer revisions, authentication, imports, orders and billing.

Record the current Vercel deployment IDs and Git revision in the release record. Confirm the exact Neon branch and recovery window. After approval, record the pre-migration recovery timestamp and rehearse restoring to a separate recovery branch. Keep the production branch and existing data. The guarded migration command is `npm --prefix backend run db:migrate` from the repository root after the direct target settings have been independently verified. Verify the runtime role can use `public.order_number_seq` when the migration role differs.

If a deploy fails, stop progression and roll back the affected application aliases to the recorded deployments. If both were promoted, restore the frontend alias first, then the backend if needed. Keep additive migrations and the sequence in place. Older releases may omit managed images or reject legacy image-path changes on a managed row. Validate that compatibility limit before enabling image operations. An in-place database restore can discard legitimate writes and requires a separate incident decision. [Vercel rollback](https://vercel.com/docs/cli/rollback)

## Deployment approval checkpoint

1. Identify the existing production projects, domains, plan, deployed Git revisions and Neon branch. Compare the actual migration journal and verify backup retention. Confirm hosted origin and secure session behavior and authorize an isolated ImageKit check.
2. Obtain explicit approval for production migration, backend deployment and frontend deployment, including any push that can trigger them. Use the reviewed release commit.
3. Record the recovery point, verify production configuration and run reviewed pending migrations. Check schema, sequence and privileges before building the candidate against production configuration.
4. From the candidate checkout linked to the **existing backend project**, run `vercel deploy --prod --skip-domain --scope <verified-team>`. Inspect the staged backend and verify health and compatibility. Run `vercel promote <backend-candidate-url> --scope <verified-team>` and verify the existing backend domain.
5. Select the **existing frontend project** and run `vercel deploy --prod --skip-domain --scope <verified-team>`. Verify the configured API and CDN origins, manifest, service worker, SPA routes and image-cache worker script. Run `vercel promote <frontend-candidate-url> --scope <verified-team>` after backend verification.
6. Smoke test the production apps with authorized existing accounts. Verify reads and PWA update behavior. Keep mutation tests on isolated systems. Stop immediately if a critical check fails.

Link locations and CLI deployment roots depend on the existing Vercel project settings. Verify them in the dashboard before using these commands. Staged production deployments still receive production environment variables. [Vercel staged deployment commands](https://vercel.com/docs/cli/deploy)

[Regression evidence](INTEGRATION_TEST_REPORT.md) · [Deployment and device instructions](DEPLOYMENT.md)
