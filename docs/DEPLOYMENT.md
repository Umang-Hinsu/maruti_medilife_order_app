# Maruti Medilife deployment

Maruti Medilife uses two Vercel projects from the same repository. Set the frontend project root to `frontend` with Vite and the `dist` build output. Set the backend project root to `backend` with Express on the Node.js runtime. Run database migrations separately when authorized.

## Production configuration

- Frontend `VITE_API_BASE_URL` points to the HTTPS backend URL ending in `/api/v1`. A relative `/api/v1` works where a same-origin proxy is configured, including the local preview fixture. Optionally set `VITE_PRODUCT_IMAGE_BASE_URL` for the approved static image origin.
- Backend `DATABASE_URL` uses a valid PostgreSQL Neon connection URL, `JWT_SECRET` uses at least 32 characters, and `FRONTEND_ORIGIN` is the exact HTTPS frontend origin with no path or trailing slash. Set these on the backend Vercel project for the deployment environment. A production configuration change takes effect on a subsequent deployment.
- Verify refresh-cookie behavior in the target browsers. Separate unrelated origins can encounter third-party cookie restrictions. Frontend and API subdomains on the same custom site preserve separate project roots and are suitable for testing the existing cookie flow.

The frontend Vercel config rewrites supported page routes to `index.html` and makes the worker, helper and manifest revalidate. Icons, compiled assets, and API paths are outside those rewrites. Workbox uses its own matching navigation allowlist and has no API runtime caching. [Vercel Vite deployment](https://vercel.com/docs/frameworks/frontend/vite) · [Vercel rewrites](https://vercel.com/docs/routing/rewrites)

## Local production verification

From the repository root in PowerShell, build the production frontend with the local relative API URL and run the browser checks with the isolated backend. The fixture uses Vite preview and can publish a second worker revision for the update test.

```powershell
$env:VITE_API_BASE_URL = '/api/v1'
npm.cmd --prefix frontend run build
$env:MARUTI_PWA_PREVIEW = '1'
$env:MARUTI_BROWSER_CHANNEL = 'msedge'
npm.cmd --prefix frontend test -- pwa.spec.ts
Remove-Item Env:MARUTI_PWA_PREVIEW
```

For manual testing, `npm run preview -- --port 5173` from `frontend` starts Vite preview with the existing local API proxy. Use an available port and configure the local backend origin to match it. Inspect the manifest, service worker, Cache Storage, IndexedDB and Network in the browser’s Application tools. Verify direct and refreshed page routes, manifest and icon MIME types, the worker update flow, and protected API traffic. Preview validates the build locally. Hosted rewrites and device installation remain release checks.

After deployment is approved, verify these checks on the real HTTPS frontend origin with an authorized test account and isolated business data. Confirm that the API responds at its own origin, static assets return their expected MIME types, and unknown frontend assets and API paths avoid the SPA fallback.

## Release readiness

The release is pending the checks in [Production readiness](PRODUCTION_READINESS.md), including the hosted preview, commercial plan eligibility and final-domain cookie behavior. Review migration 0007 before applying it to the business database.

## Phase 25A.4 release

1. After approval, verify the intended direct Neon migration host and database. Review pending migrations and the existing order number formats. Schedule a low-traffic window because migration 0008 briefly locks the orders table.
2. From `backend/`, run `npm run db:migrate` with the approved `DATABASE_MIGRATION_URL`, `DATABASE_MIGRATION_HOST` and `DATABASE_MIGRATION_NAME`. If the runtime and migration roles differ, have the database operator grant the runtime role `USAGE` on `public.order_number_seq`. Verify the migration journal, column default and role privilege without consuming a sequence value.
3. Redeploy the backend, then the frontend Vercel project. Both versions use the same API contract, and the database default takes effect as soon as the migration commits. Verify display, search and printing against legitimate orders. Keep test writes on an isolated branch. Preserve the sequence if an application release is rolled back.

## Phase 25B.2 product image release

After approval, apply pending migrations through `0010_product_image_mutations.sql` using the direct Neon migration connection before deploying the new backend. Configure `IMAGEKIT_PRIVATE_KEY` and `IMAGEKIT_URL_ENDPOINT` on the backend Vercel project only. `IMAGEKIT_PUBLIC_KEY` is optional. Set `IMAGEKIT_TIMEOUT_MS` only to override the default. Verify the endpoint against an explicitly authorized isolated test folder before enabling production uploads. For a custom CDN endpoint, set the public `VITE_IMAGEKIT_URL_ENDPOINT` to the matching HTTPS base on the frontend and verify the frontend CSP permits that origin. Keep Sharp's optional Linux runtime packages in the npm install. The validation and SDK use buffers on Node.js 22 and require no persistent filesystem. [Sharp platform installation](https://sharp.pixelplumbing.com/install/)

For pending ImageKit cleanup, run `npm run images:cleanup` from `backend/` with `IMAGE_CLEANUP_CONFIRM=1` and the same direct Neon connection and target verification settings as the migration command. It processes a bounded batch of eligible journal records and retains failures for retry. Review the target before invoking it against any hosted database.

## Phase 25B.3 image cache settings

Set the public frontend `VITE_IMAGEKIT_URL_ENDPOINT` to the approved HTTPS CDN and account path. It must match the backend delivery endpoint. Without the frontend setting the worker leaves caching disabled. Verify anonymous CORS WebP responses against the authorized CDN. Serve `/product-image-cache.js` as JavaScript with revalidation. The cache entry limits, maximum age and queue concurrency are documented in `frontend/.env.example`. The release requires no database migration or backend API changes.

For isolated worker testing, run from `frontend/` with OpenSSL and a Playwright Chromium browser installed. The fixture uses its own short-lived certificate and measures requests at the local server.

```powershell
$env:VITE_IMAGEKIT_URL_ENDPOINT = 'https://imagekit.fixture.test/account'
npm run build
$env:MARUTI_PWA_PREVIEW = '1'
$env:MARUTI_IMAGE_CACHE_TEST = '1'
$env:MARUTI_BROWSER_CHANNEL = 'msedge'
npm test -- image-cache.spec.ts pwa.spec.ts
```

For the limit case, rebuild with `VITE_IMAGE_CACHE_THUMBNAIL_LIMIT=2` and `VITE_IMAGE_CACHE_FULL_LIMIT=1`, set `MARUTI_IMAGE_CACHE_LIMITS_TEST=1` and run the test named **enforces independent configured limits**. Remove the fixture variables before building a release.

## Phase 25C operator checks

Use the approved release sequence in [Production readiness](PRODUCTION_READINESS.md). Record both existing project identifiers, production URLs, deployment IDs, Node runtime and the production database branch before planning any change. Compare the production Drizzle journal with the migrations in Git in a read-only session and verify the recovery window. Keep production credentials in the existing secret stores. Production alias changes and migration runs require explicit approval.

### Installed PWA after the approved deployment

- On Android, open the existing installed app while online and wait for the update prompt. Finish or cancel any in-progress operation before choosing **Update Now**. Check that Products, Customers, Orders and Data synchronization still load after the app reloads. Verify a previously downloaded, unchanged image remains available.
- On PC, open the installed Edge or Chrome app. Close extra Maruti Medilife tabs when prompted. Use **Account → App update** if the notification was deferred. Confirm that the existing app updates in place and the printable order document opens in print preview.
- On iOS or iPadOS, open the existing Home Screen app while online. Use the existing **Share → Add to Home Screen** instructions only if installing for the first time. Validate sign-in restoration, zoom, and offline browsing on the actual device.
- An older IndexedDB database can require a fresh catalog snapshot on upgrade. The Phase 25 image metadata upgrade marks inventory for refresh and retains compatible customer data. An ordinary application update preserves compatible image caches. A deliberate logout clears image caches under the current owner policy.

The local production-preview suite emulates update behavior. Physical device, hosted cookie and installed production PWA checks remain pending.

After confirming the target, check the migration journal and runtime capabilities in the approved read-only SQL console with the following queries. Compare the recorded timestamps with `backend/drizzle/meta/_journal.json` and verify the new schema after migration.

```sql
select current_database(), current_user;
select to_regclass('drizzle.__drizzle_migrations');
select created_at from drizzle.__drizzle_migrations order by created_at;
select to_regclass('public.order_number_seq'), to_regclass('public.product_image_mutations');
select column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'products'
  and column_name in ('image_url', 'image_file_id', 'image_version', 'image_updated_at');
```

For rollback, use `vercel rollback <recorded-previous-deployment-id> --scope <verified-team>` in the affected project after the operator verifies the target and consequence. Application rollback retains the deployed schema and business writes.

## Phase 25D reset and coordinated release

Use the existing Vercel projects and confirm the destination on Neon before connecting. Review the applied Drizzle journal and arrange a recovery point. Keep business writes paused from preflight through the final reset and release verification. Obtain the required deployment approval before cutover. Stage the new backend first and ensure previous backend code cannot process requests across the destructive customer schema change. Apply reviewed migrations through 0012, promote the backend, and verify its schema and health before promoting the frontend and resuming writes.

From the repository root, use npm --prefix backend run db:reset:inspect after configuring DATABASE_MIGRATION_URL, DATABASE_MIGRATION_HOST and DATABASE_MIGRATION_NAME for the verified direct Neon target. After verifying the recovery point, set BUSINESS_RESET_RECOVERY_POINT to its reference, BUSINESS_RESET_MANIFEST to a new private file outside the repository, and BUSINESS_RESET_CONFIRM to 1 for the authorized run. Execute npm --prefix backend run db:reset:business while business writes remain paused.

The transaction preserves login users, password hashes, sessions, schema and migration history. It refuses to proceed while an image operation or cleanup task is unresolved. Review those records and reconcile them before proceeding. Separate authorization is required before cloud deletion. The private manifest lists previously assigned ImageKit assets retained in cloud storage. Verify the final table counts and check the unapplied sequence state without calling nextval or inserting a test order. The first business order after reset should receive ORD-000001.

The manifest is written before deletion and remains on disk if the database transaction rolls back. Keep it as a record of the attempt and configure a fresh manifest path before retrying.
