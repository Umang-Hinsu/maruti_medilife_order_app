# Phase 25 integration test report

Tested 29 November 2026, Asia/Kolkata. Both packages declare version 0.1.0. Source was the Phase 25 working tree based on Git commit `cf16358`.

Windows, Node.js 22.17.1, Edge, Playwright, Vitest and Supertest. Integration tests apply migrations to disposable PGlite databases with synthetic users and records. Vite production preview uses the built frontend and the compiled Express fixture. The actual PharmaCare workbook was read locally for parser verification. A separate smoke test used a newly provisioned, unclaimed Neon project with synthetic data and in-memory credentials. Production data was untouched.

## Results

Final automated suite results were **147 passed, 0 failed** across 82 backend and 65 frontend tests. The default browser run passed 57 tests, and eight environment-specific tests passed in their separate runs. Both type checks, frontend ESLint, and both production builds passed. The backend package has no ESLint configuration or lint command. Production-mode Express startup, liveness and configured CORS passed with a placeholder database URL. The frontend build contained no database URL, signing-secret identifier or private-key marker.

| Area | Result | Evidence |
| --- | --- | --- |
| Authentication | PASS locally | Credentials, inactive account, expiration, token rotation and concurrency, restoration, direct protected routes, logout and cross-tab teardown. |
| Database integrity | PASS locally | Foreign keys, identity, uniqueness, money and stock checks, revisions, idempotency and historical snapshots. Migration 0007 enforces approved order statuses. |
| Isolated Neon smoke test | PASS | All eight migrations applied over a direct TLS connection. The production Express app used a pooled Neon connection, issued two secure login cookies, and serialized a race for the last unit. One request returned 201, the other returned 409, and final stock was zero with one persisted order. The two requests took 6,063 ms in total. |
| Hosted database coverage | NOT RUN | The full browser suite, hosted rollback and restore rehearsal, and representative business-load timing were outside the Neon smoke test. |
| Excel and inventory | PASS locally | Actual workbook parser, malformed and oversized files, synthetic replacement, reactivation, stale preview, race and rollback cases. |
| Orders and billing | PASS locally | Authoritative totals, stock changes, idempotency, competing writes, billing, reopening and manual acknowledgment. |
| Customer and catalog | PASS locally | Creation, editing, inactive state, duplicate warnings, local filters, revision changes and image path safeguards. A concurrent two-user patch test preserved changes to separate fields. |
| Responsive behavior | PASS locally | Eleven routes fit 320, 360, 390, 430, 768, 1024, 1366 and 1920 px. Reviewed 16 desktop and mobile references. The design spec Markdown and separate design asset directory were unavailable. Full pixel matching was NOT RUN. |
| Print | PASS locally | A4 multi-page PDF, protected data and historical amounts. Physical mobile printing was NOT RUN. |
| IndexedDB | PASS locally | Cold and warm sync, conditional 304, partial and stale responses, quota failure, cross-tab invalidation and logout. |
| PWA | PASS locally | Manifest assets, API exclusion, offline shell, installation UI, real waiting worker, preserved IndexedDB and targeted cache cleanup. A fresh temporary Edge profile passed the browser audit, detected the custom icon, installed, launched in standalone mode and signed in. Physical Android and iOS were NOT RUN. |
| Security | PASS for local checks | Reviewed authentication, CORS/CSRF, throttling, input and upload validation, SQL parameterization, cache exclusion and error handling. |
| Dependency advisory scan | PASS | npm reported zero known production dependency vulnerabilities in both packages. |
| Hosted Vercel | NOT RUN | Final HTTPS origins, deployed cookies, payload behavior and cold starts require an approved preview. |

## Two-user workflow

| Operation | Expected and observed |
| --- | --- |
| User 1 signs in and previews | Available stock remains 5 during read-only preview. |
| Confirm and synchronize | Stock becomes 3 and the new product appears in IndexedDB. |
| Create customer and sign in as User 2 | User 2 uses a separate browser context and receives the shared inventory and customer snapshots. |
| Order and offline guard | Confirmation is disabled offline. A live order deducts one unit and leaves 2. |
| Dashboard and document | Dashboard shows 3 total and 2 pending. Document shows the saved address and ₹8.25 MRP. |
| Billing and editing | Billing leaves stock at 2. Billed edit reduces stock to 1 and raises the reconciliation flag. |
| Acknowledgement and cancellation | Acknowledgement clears the flag. Cancellation restores stock to 3. |
| Replacement import | New product appears, omitted product leaves the active catalog, MRP becomes ₹9.00, and the existing image path persists. The historical document retains the original address and ₹16.50 total. |
| Stale and concurrent writes | Separate isolated tests exercise stale previews and simultaneous order submissions. |
| PWA update | Separate built-preview tests verify that drafts, unknown outcomes and workbook previews defer activation. |
| Both users sign out | Both return to login and their IndexedDB ownership metadata clears. |

## Measurements

- Zero API requests during tested local product/customer filtering and order quantity edits. Warm sync makes one version request. A changed dataset adds one snapshot request. Printing makes zero extra requests after one document fetch. Billing makes one status request and zero inventory/sync requests.
- Synthetic browser samples measured 59 ms for preview, 119 ms for confirmation and 82 ms for order confirmation, including browser action overhead. They issued 6, 13 and 13 Drizzle-logged SQL statements and transferred response bodies of 1,294, 675 and 1,202 bytes. Inventory and customer snapshots issued 5 and 4 statements and returned 799 and 432 bytes. The SQL counts include transaction statements. The synthetic BIFF workbook was 4,096 bytes. Multipart payloads measured 4,299 bytes for preview and 4,713 bytes for confirmation.
- The approved 23,247-byte workbook passed parser verification. Seven local runs had a median of 24 ms and a 20–74 ms range.
- Representative SQL across 10,000 synthetic PGlite orders took 25.950 ms for grouped dashboard counts and 0.456 ms for an indexed history page. The 200-record customer cache test measured 8.5 ms median and 9.6 ms p95 across 24 lookups.
- Production output main chunk measured 361.05 kB, 114.09 kB gzip. All 26 compiled JavaScript chunks totaled 755,253 bytes, or 245,642 bytes gzipped individually. Nine CSS files totaled 29,797 bytes, or 10,019 bytes gzipped. Workbox generated 43 precache entries totaling about 768 KiB.

## Findings

The visual review compared rendered screenshots with the supplied desktop and mobile references. The screens retain the blue desktop sidebar, mobile bottom navigation, three dashboard cards, responsive tables or cards, and distinct print styling. The product-image reference depicts an upload screen. The approved implementation edits a relative image path. No design changes were made in this phase.

- **Medium, fixed.** PostgreSQL accepted arbitrary nonempty order statuses, although the API enforces its allowed statuses. Migration 0007 rejects unknown values. A database regression verifies that the previous valid status remains after a rejected update.
- **High, release blocker.** Verify hosted session restoration and rotation. Browsers can restrict refresh cookies when the frontend and API use unrelated sites. [Browser cookie restrictions](https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/Third-party_cookies)
- **High, release blocker.** Confirm the commercial plan, final origins and production database backup and restore procedure. No critical application defect was confirmed in the completed checks.
- **Medium, open.** The backend development advisory scan reported four moderate entries for the Drizzle Kit and esbuild dependency chain. The frontend lockfile bulk advisory query returned moderate advisories for development dependencies `minimatch` and `glob`. Both production-only scans were clean. No dependency upgrade was applied.

The local Drizzle generator hit a Windows `uv_os_get_passwd` error. Migration SQL and matching snapshot metadata were prepared directly. The migration chain ran successfully on PGlite and temporary Neon.

[Production readiness](PRODUCTION_READINESS.md)

## Phase 25C regression, 1 December 2026

The release candidate began at `508a93c`. The automated run passed **189 distinct cases**. It ran 102 backend cases and 87 browser cases. The default browser run passed 74 cases and skipped 13 opt-ins. Those 13 passed in separate isolated runs covering live fixture orders, workbook confirmation, the two-user workflow, the production-preview worker and configured cache limits. Frontend and backend type checking and production builds and frontend lint passed. Backend lint was not run because this repository has no backend lint command. The test environment used Node.js 22.17.1 and Microsoft Edge on Windows.

The Phase 25A.1–25B.3 matrix is in [Production readiness](PRODUCTION_READINESS.md). Local verification exercised secure-cookie attributes, JWT and refresh-session lifecycle, business mutations, concurrency and idempotency, isolated migration upgrades, PDF printing, responsive routes, image compression, worker updates and cache invalidation. Non-destructive hosted smoke tests, production cookie behavior, live ImageKit and physical-device checks were not run. Provider failures were mocked and the production-build worker used a loopback HTTPS fixture. Production database access was not attempted.

### Security and dependency review

Both production-only npm advisory scans returned zero entries. Full scans returned four moderate development dependency entries per package. The frontend reports the Workbox build chain through `glob` and `minimatch`. The backend reports the Drizzle Kit loader chain through `esbuild`. The registry proposed semver-major downgrades. Lockfiles were preserved and the development tools were reviewed separately from runtime dependencies. [Glob advisory](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) · [Minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249) · [esbuild advisory](https://github.com/advisories/GHSA-67mh-4wv8-2f99)

A scoped scan searched the reachable history and current non-ignored files for common private-key and provider token markers, embedded Neon password URLs and exact matches to locally configured secret values. It returned zero matches. The actual .env files, private workbook and build artifacts were excluded from Git. JWT validation, bcrypt hashing, credentialed origin matching, CSRF, upload bounds, parameterized queries, safe errors and managed-asset cleanup were reviewed and exercised by the automated suite.

### Release measurements

| Measurement | Observed |
| --- | --- |
| Local production preview to visible login | 130.0–145.1 ms across five browser samples |
| Default frontend JavaScript | 795,298 bytes across 31 chunks, 259,812 gzip bytes summed per chunk |
| Default frontend CSS | 38,399 bytes across 10 files, 12,163 gzip bytes summed per file |
| Backend output | 166,452 JavaScript bytes across 58 files, excluding dependencies |
| Private workbook | 23,247 bytes, 10 companies and 323 products, median parse 17.9 ms across seven runs |
| Synthetic workbook preview and confirm | 55 ms and 116 ms browser actions. Multipart request sizes 4,299 and 4,713 bytes |
| Inventory and customer snapshot response bodies | 970 and 407 bytes in the two-user fixture |
| Local product and customer search | 15.3 and 8.4 ms median, 18.5 and 10.1 ms p95. No requests during the measured local search loops |
| Browser compression sample | Synthetic JPEG 1,121.3 KB to 188.8 KB WebP. File selection to decoded preview took 1,069.7 ms in one local run, including browser automation overhead |
| Actual HTTPS fixture image GETs | 1 initial thumbnail and 1 first full-size view. 0 additional for warm search, repeat view, New Order, browser restart and compatible worker update |
| Manual cached thumbnails | 8 GETs for 8 missing entries, with 4 peak concurrency. 588 response-body bytes across 6 saved thumbnails |
| Workbox shell | 49 precache entries, 815.29 KiB in the default production build |

These are local fixture measurements. Real ImageKit response headers, production latency, hosted multipart and Linux Sharp behavior remain deployment checks.
