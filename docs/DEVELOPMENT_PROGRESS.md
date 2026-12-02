# Development progress

## Phase 25B.2 — Product image upload, compression, replacement and removal

The preceding session left the backend journal, migration and routes, browser compression and image controls, and metadata synchronization in the working tree. The resume audit found a failing garbage collection query, an interrupted verification run and documentation still describing upload as deferred. The cleanup query now uses a supported PostgreSQL suffix comparison, and assignment error recovery checks for a durable commit before returning an error. The frontend distinguishes server confirmation from cache recovery, and Playwright loads Sharp before importing the backend fixture.

| Requirement | Status | Evidence |
| --- | --- | --- |
| Selection, 5 MB limit, JPEG/PNG/WebP validation and temporary preview | COMPLETE | The picker checks signatures, rejects animated inputs and outsized decoded dimensions, and revokes previews. |
| Browser compression, 1200 px limits, 150–200 KB target and 300 KB maximum | COMPLETE | Canvas encodes still WebP with bounded compression steps. The target is best effort. Output size and MIME are enforced. |
| Add, replace, remove, API validation and authorization | COMPLETE | Existing Product Details and authenticated POST/DELETE routes use independent validation and a persistent image version. |
| ImageKit upload and deletion | COMPLETE | Provider adapter and mocked tests verify upload, lookup, deletion and error handling. Live integration remains blocked on configuration and isolated authorization. |
| Metadata, concurrent updates, idempotency and durable cleanup | COMPLETE | Migration 0010, inventory-locked assignment, request replay and bounded cleanup. |
| Inventory revision and IndexedDB | COMPLETE | Confirmed changes apply revision-aware deltas or fetch only an inventory snapshot. |
| Shared thumbnails, full-screen viewer and responsive layout | COMPLETE | Covered by desktop, tablet and mobile browser tests, including touch zoom and placeholder fallback. |
| Excel import compatibility | COMPLETE | Isolated backend tests preserve image metadata during stock changes, deactivation and reactivation. |
| Automated verification | COMPLETE | Backend 102/102 passed. The browser suite passed 74 default cases and all eight opt-in cases in separate isolated runs. Coverage includes managed add, replace and remove, uncertain response retry, EXIF orientation and removal, logout during upload, CDN variants, PWA production preview and workbook and order workflows. |
| Project documentation | COMPLETE | The image workflow, API, sync, operations and future Workbox scope are documented. |
| Live ImageKit and production migration | BLOCKED | Local backend .env lacks IMAGEKIT_PRIVATE_KEY and IMAGEKIT_URL_ENDPOINT. IMAGEKIT_PUBLIC_KEY and IMAGEKIT_TIMEOUT_MS are optional. No production operations were authorized. |

### Changed files

- Backend feature files include `src/modules/product-images/image.routes.ts`, `image-mutations.ts`, `imagekit.service.ts`, `image-validation.ts`, `src/app.ts`, catalog snapshot handling in `catalog.routes.ts` and `catalog.service.ts`, and `src/db/schema/product-image-mutations.ts` with its schema export. Migration files are `drizzle/0010_product_image_mutations.sql`, `drizzle/meta/0010_snapshot.json` and `drizzle/meta/_journal.json`. Cleanup uses `local/database.ts` and the script in `package.json`. Coverage includes `tests/image-mutations.test.ts`, `tests/product-images.test.ts` and `tests/catalog.test.ts`.
- Frontend inventory files include `compress-product-image.ts`, `product-image-management.tsx`, `product-details-page.tsx`, `product-image.tsx`, `product-image-viewer.tsx`, `products-page.tsx`, `presentation.ts`, `contracts.ts` and `inventory.css`. Order consumers are `order-form.tsx`, `order-pages.tsx` and `product-quantity-dialog.tsx`. Cache updates use `src/lib/db/cache.ts` and the sync contracts, mutation handler and repository. Browser changes include `tests/setup.mjs`, `inventory.spec.ts`, `sync.spec.ts`, `dashboard.spec.ts` and `order-document.spec.ts`. The frontend environment example documents the optional CDN base.
- Documentation includes `AGENTS.md` and the image management, requirements, frontend, backend, API, database, sync, PWA, architecture, deployment and development progress documents. The Git ignore configuration allows the progress document to be tracked.

Migration 0010 is present locally and exercised by isolated tests. Backend typecheck and production build and frontend typecheck, lint and production build passed. A synthetic JPEG compressed from 1,121.3 KB to 188.8 KB in Chromium. No Phase 25B.2 dependencies were added.

Phase 25B.2 is complete in the workspace. The next release task after authorization is to configure ImageKit and verify upload, lookup, delivery and deletion against the isolated ImageKit folder. Production migration and deployment require separate approval. Phase 25B.3 awaits approval.

## Phase 25B.3

Phase 25B.3 is complete in the workspace. The existing Workbox worker imports an exact-endpoint Cache First handler. IndexedDB commits trigger targeted invalidation, the worker closes a viewer using an obsolete variant across tabs, and Data synchronization manages thumbnails and local Cache Storage.

- Frontend configuration and worker changes are in `vite.config.ts`, `vercel.json`, `.env.example`, `eslint.config.js`, and `worker/product-image-cache.js`.
- App changes are in `src/lib/pwa/image-cache.ts`, `src/lib/sync/mutations.ts`, `src/lib/sync/snapshots.ts`, `src/features/auth/session.ts`, the Data synchronization screen and panel, and inventory image presentation, thumbnail, viewer and styles.
- The fixture and checks are in `tests/image-cache.spec.ts`, `tests/image-fixture.mjs`, `tests/image-test-options.ts`, `tests/setup.mjs`, `tests/vite.config.ts`, `tests/sync.spec.ts`, and `playwright.config.ts`. The offline regression now waits for the lazy route to finish loading before disconnecting.
- Frontend lint, type checking and production builds passed. Browser verification passed 52 targeted regressions, nine production-preview cases, and a separate cache limit case with two thumbnail slots and one full-size slot. The backend passed 102 tests. The restart test uses a temporary persistent profile and reapplies its isolated test session cookie explicitly.
- No app dependencies, backend changes, database migrations or deployments were added in this phase. No production inventory or images were touched.

Actual ImageKit CORS and production performance remain blocked because the local frontend and backend endpoint settings are absent. Physical mobile devices and native installed-app startup remain untested. Fixture measurements and configuration are in [Image management](IMAGE_MANAGEMENT.md) and [Deployment](DEPLOYMENT.md). Await approval for Phase 25C and verify the approved live CDN before release.

## Phase 25C regression and approval gate

The candidate was reviewed against base commit `508a93c`. ProductLedger.XLS exists locally and passed read-only parsing. All database mutations in this phase ran against disposable PGlite with synthetic records, and provider calls used mocks or the isolated HTTPS image fixture. The runtime database configured in the local .env is an unverified target and was never opened. Existing hosted deployment IDs and plans were unavailable.

The release sequence, pending migration review, recovery instructions and blockers are in [Production readiness](PRODUCTION_READINESS.md). Final test counts and measurements are in [Integration test report](INTEGRATION_TEST_REPORT.md). No production approval was implied by starting Phase 25C. Next task is identifying the existing Vercel and Neon targets through read-only access and verifying live ImageKit against a separately authorized isolated folder. The production migration and deployment checkpoint remains closed.

## Phase 25D

The local customer migration drops four legacy columns and two indexes. The image screen releases navigation after a failed or uncertain request and retains the retry payload during in-app navigation. Two forward migrations and a guarded reset command prepare the existing database for fresh business testing. See the bug fix report and deployment runbook for local evidence and hosted prerequisites.
