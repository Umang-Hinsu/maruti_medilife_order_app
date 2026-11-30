# Maruti Medilife frontend

Phases 13 through 24 implement the authenticated frontend, dashboard, catalog, customers, orders, billing, stock import, printable documents and PWA installation and updates. Deployment requires explicit approval.

## Local development

Use Node.js 22.13+ within the 22.x release line. In separate terminals from the repository root, run:

```powershell
npm.cmd ci --prefix backend
npm.cmd run dev --prefix backend

npm.cmd ci --prefix frontend
npm.cmd run dev --prefix frontend
```

Use `http://localhost:5173` and set the backend's local `FRONTEND_ORIGIN` to that exact value. The Vite proxy forwards `/api/v1` to `http://localhost:3000` and preserves the browser Origin header. Check `http://localhost:5173/api/v1/health` for a public liveness response. For a direct connection, set `VITE_API_BASE_URL` in `frontend/.env.local` to the API server URL including `/api/v1`. Production direct connections require HTTPS. The relative value requires a same-origin proxy wherever used. Keep database credentials and JWT signing secrets on the backend.

```powershell
npm.cmd run typecheck --prefix frontend
npm.cmd run lint --prefix frontend
npm.cmd run build --prefix frontend
```

## Implemented foundation

| Directory | Responsibility |
|---|---|
| `src/app/providers`, `src/app/router` | Application setup, QueryClient, route gates and error boundary |
| `src/components/common`, `src/components/layout` | Route messages, connectivity notice and layout outlet |
| `src/features/{auth,dashboard,inventory,customers,orders,billing,stock-import}` | Feature contracts, auth/session service, dashboard query, order submission |
| `src/lib/{api,db,sync,pwa}` | Axios clients, error normalization, Dexie and synchronization, PWA installation and update coordination |
| `src/hooks`, `src/stores`, `src/types`, `src/styles` | Browser connectivity events, lightweight Zustand state, shared transport types, neutral tokens |
| `public`, `src/assets`, `src/components/ui`, `src/utils` | Reserved for approved assets and shared code as needed |

React Router provides `/login` and a protected dashboard at `/`, product browsing at `/products`, and protected placeholders for `/customers`, `/orders`, `/orders/new`, `/orders/:id`, `/orders/:id/edit`, `/billing` and `/stock-import`. One router serves mobile and desktop.

Axios uses a 15-second timeout and normalizes HTTP errors, including workbook validation data and Retry-After when exposed. Pass a browser FormData body for uploads, including the `file` field. Let Axios and the browser set the multipart boundary. Transport types follow the running backend. MRP, amounts, total order quantity and revisions are strings. Order mutation deltas identify products as `productId`. Refresh returns only the access token and expiry. Bootstrap follows it with `GET /auth/me` to get the user.

The access token lives in module memory. The browser manages the HTTP-only refresh cookie. Auth POSTs use credentials and `X-CSRF-Protection: 1`. Refresh is shared within a tab, and Web Locks serialize refresh and logout across tabs where available. A bearer GET or HEAD can be replayed once after a 401. Order writes use the caller's original `mutationRequestId`, and an explicit retry after an uncertain result must reuse the same payload and ID. The client blocks order writes when offline or after a detected API connectivity failure. A connection check can re-enable writes. Logout clears in-memory session and query state and atomically clears the browser's catalog tables. A storage event clears state in other tabs. A non-secret browser marker prevents automatic restore after local logout. Failed server revocation is reported on the sign-in page. See [authentication](FRONTEND_AUTH.md) for lifecycle and tests.

TanStack Query coalesces requests by key, permits one retry for transient read failures, and uses a 30-second default stale time with focus and reconnect refetch disabled. The dashboard summary opts into refetch on mount. Successful order mutations invalidate order data and the dashboard summary. Zustand holds session UI, connectivity and synchronization status. Dexie holds inventory and customer data and revision metadata. See [synchronization](SYNC.md) for the implemented snapshot lifecycle, indexes and observed request counts.

## Later phases

The login form uses React Hook Form and Zod with the backend username and UTF-8 password length constraints. The responsive layout follows the approved dashboard references. Desktop and mobile use the same dashboard counts, with no recent-orders section on desktop. The supplied app icon is tracked under `frontend/public/icons/`.

## Responsive shell

The protected route group mounts one AppLayout with a shared header, account menu, connectivity notice and main Outlet. The layout remains mounted when moving between features. The login page uses its own layout. The account menu calls the existing sign-out action and clears session-scoped state through the auth lifecycle.

The desktop sidebar appears at 64rem and above. Smaller viewports use a fixed bottom bar with Dashboard, Products, Customers, Orders and More. Billing and Stock import are available under More and in the desktop sidebar. These labels, order, breakpoint and icons are provisional until finalized Figma references are available. Navigation items and the protected route list share src/app/router/navigation.ts. React Router handles active link announcements, nested order pages and browser history. Route changes do not fetch inventory or trigger API calls from the shell.

PageContainer and PageHeader provide the shared page frame. Shared UI includes page states, the connection banner, buttons, labeled form inputs, status badges and a native confirmation dialog with keyboard cancellation and default focus on Cancel. The dashboard displays the three approved summary counts through one query. The Products route includes the active company filter.

Safe-area insets pad the header, content and fixed bottom bar. The layout reserves bottom space so controls remain reachable when scrolling. On short mobile viewports the bar yields while a text field is focused. The connection banner uses browser and API reachability and offers a manual health check after a transport failure. Online-only order operations keep their existing API guard.

## Live dashboard

The home route loads one shared responsive dashboard. On mobile, the blue, amber and green cards stack. Desktop shows a three-card row and the four quick actions present in the PC screenshot. The screen does not show recent orders. The visual references are docs/design/mobile/Screenshot 2026-11-06 100136.png and docs/design/desktop/Screenshot 2026-11-29 123202.png. Colors and spacing were matched from those screenshots. The dashboard retains the existing navigation and account control and uses Lucide in place of the missing logo export.

The Axios client requests GET /api/v1/dashboard/summary with no date parameters, so counts are all-time. PostgreSQL counts both users and excludes cancelled orders. TanStack Query keys the summary by account, keeps it in memory with a 30-second stale time, deduplicates requests, checks stale data on focus, and refetches after reconnect or count-changing order mutations. Opening the dashboard with stale or absent data uses one summary call. The browser tests observed zero extra calls when reopening within the fresh window and one request shared by three concurrent consumers.

Initial requests show skeletons. Confirmed zero counts show an empty-state message. Requests that fail can be retried, and previous totals are explicitly labeled during a connection interruption or failed refresh. Pending Billing and Billed lead to the existing Orders route with a status query. The Orders history applies those status filters. Total Bills is static because the current order list has no combined non-cancelled status filter.

Feature code can call invalidateDashboardSummary after a confirmed count-changing write. The existing order submission helper handles confirmation, cancellation, status transitions and reconciliation that cancels an order. Customer updates, inventory changes and edits that preserve order status leave the dashboard query unchanged.

## Products and companies

The protected Products route lazy-loads the inventory feature. It renders mobile stock rows below 64rem and a desktop table at and above 64rem. Each layout displays the product image, name, company, packing, sellable stock and exact INR MRP. Zero-stock products remain visible with an Out of stock label. The company dropdown uses active companies in IndexedDB, and a removed company resets the selection to All companies. The mobile stock and desktop stock screenshots guided the layout. The product image screenshot guided the editor. DESIGN.md and original branding and product assets were unavailable. The path editor adapts the screenshot's upload design to the existing path API.

Local searches match a case-insensitive substring in the product or company name. A selected company narrows the product scan through the companyId index. The screen listens for inventory revision changes and reads the products and companies together in the same authenticated Dexie transaction. Opening the screen with a warm cache, typing search text and changing the company send zero catalog API requests. Manual refresh with one changed inventory revision uses two requests, one combined version and one inventory snapshot. A benchmark in Edge with 323 synthetic products and 10 companies measured a 13.1 ms median and 17.8 ms p95 across 24 indexed and unfiltered local lookups.

Set VITE_PRODUCT_IMAGE_BASE_URL to a browser-accessible HTTPS directory or a same-origin directory path such as /product-images/. The app does not provide a production image host. Valid relative paths resolve beneath that directory, and missing, invalid or broken images use the package fallback. The editor submits a validated relative path or null to PATCH /products/:id/image. A confirmed result updates IndexedDB through the existing revision-aware delta handler. Revision gaps use the normal snapshot fallback. This is one PATCH when the cache can apply the delta. Stock and MRP remain read-only, and the editor requires a live connection. Cached values are visibly labeled during a sync or connection failure.

## Customer management

The protected Customers route renders list rows on mobile and a table on desktop. The mobile and desktop customer screenshots guided the layouts, with shared native dialogs for details, forms and confirmations. Dedicated form and details designs, DESIGN.md and original assets were unavailable. Customer details and lists show Party Name and any saved Address.

Active browsing and the reusable CustomerSelector use Dexie. Party Name search runs locally and makes zero API requests. The selector shows Party Name and Address when available. Edge measured 9.2 ms median and 10.7 ms p95 across 24 local substring lookups on 200 fixture records. A details or edit dialog can read the full record with one GET. Inactive customers use the paginated server endpoint only when the inactive view is opened. The selector emits a customer UUID, supports clearing and optional Add integration, and clears a selected customer removed from the active cache.

Create and edit require Party Name and accept an optional Address textarea as the only inputs, using the same field limits as the backend. A failed request preserves the form. Edit sends only modified fields. The backend reports possible duplicates after saving. The screen shows matched fields and lets the user inspect returned matches. Deactivation requires confirmation and leaves historical orders available. Restore reactivates the same record. Each write uses one API mutation and applies the returned revision through the existing sync service. The inactive list revalidates after restoration. A revision gap uses the combined version check and customer snapshot. The backend has no optimistic edit precondition, so simultaneous customer edits are governed by the existing API.

Previously verified users can browse active cache records during a connection interruption and see a stale-data message. Create, edit, deactivate and restore require connectivity. Customer records and query data clear on logout.

## Order creation, editing and cancellation

The protected routes /orders/new, /orders/:id and /orders/:id/edit use the shared shell. The mobile order and order detail screenshots guided the stacked layout. The desktop order and details screenshots guided the split entry view and order summary. Original assets and DESIGN.md were unavailable. Batch, expiry and billing controls shown in the references are outside this phase. Order history and billing are documented below.

Order entry reuses the IndexedDB customer selector, inventory search and company filtering. The desktop reference's add-customer action opens the existing form without discarding the current order. Selected lines and notes live in memory only. A quantity must be a positive whole number. On an edit, only the increase above the saved quantity is tested against cached stock. This follows the backend's deduction rule and does not estimate how much stock a reduction will restore. Existing lines retain their saved MRP. Newly added lines capture the current cached MRP and require review if that price changes. Preview calculations use BigInt paise.

The server confirms the order number, status, snapshots and final amounts. Submissions use one mutation request normally. An uncertain response freezes the draft and offers a retry with the original payload and UUID. Normal navigation warns before discarding an unfinished draft. Form state is cleared on logout. Order details display the recorded snapshots. A billed edit or cancellation can require external PharmaCare reconciliation. The frontend displays that flag and leaves billing references intact.

Cancellation asks for confirmation. If the API reports cross-import ambiguity, the app requires explicit quantities and a reason for the audited reconciliation endpoint. The request uses the returned order revision and import generation. Inventory changes apply through the existing revision-aware cache, and order and dashboard queries invalidate after confirmed changes. Browser verification against the isolated backend observed one POST for confirmation, one PATCH for editing and one POST for cancellation. Cached stock moved from 5 to 3 to 2 and back to 5. Local search and quantity changes made zero API requests.

Run the isolated browser order flow with MARUTI_LIVE_ORDERS=1 and npm run test --prefix frontend -- orders-flow.spec.ts. This starts a fresh disposable fixture so revision changes do not affect the baseline synchronization tests.

## Billing and order history

The protected /orders and /billing routes share the same paginated order query and mobile list or desktop table. The history view supports status, customer, order date, reconciliation flag and explicit search by order number, historical customer name or external bill number. Filters are encoded in the URL and reset the page. Date inputs map to Asia/Kolkata day boundaries using the backend instant filters. Customer choices come from IndexedDB. Historical inactive customers remain discoverable through the order snapshot search, and existing customer IDs remain valid filters. One request loads up to 25 orders, with no per-row details or history calls. Billing defaults to Pending Billing and has a Billed tab.

Order details use historical snapshots and show billing metadata. Billing forms use the existing expected order revision and mutation UUID. Mark as billed records a manually completed PharmaCare step. Reopen preserves the previous bill reference and records an optional reason. Acknowledging reconciliation requires a reason and an explicit confirmation after manual corrections. Cancelled orders can be acknowledged when flagged. The status history loads on demand in pages and shows actor, Indian timestamp, revision, reason and billing references.

Billing status changes invalidate affected order views, status history and dashboard counts. Acknowledgement refreshes affected order lists and details. Billing writes do not request or update inventory. Unsure outcomes retain the exact original payload in memory for a safe retry. Concurrent status conflicts require reviewing the server's latest order. Previously loaded results are marked as potentially outdated during a connection failure, and offline actions remain disabled.

The mobile and desktop Order History screenshots guided both routes. There was no standalone billing reference, DESIGN.md or original asset export. Summary widgets remain on the dashboard. Isolated browser tests measured one list request per filter or uncached page, one status mutation per confirmation and no inventory requests triggered by billing.

## Excel stock import

The protected /stock-import route supports an accessible file picker and drag-and-drop. The selected workbook stays in memory. Extension and file-size checks are preliminary, and the API validates workbook bytes, rows, identities and totals. The mobile and desktop import screenshots guided the blue drop zone, confirmation and desktop guide. Dedicated preview and history designs, DESIGN.md and original assets were unavailable.

The frontend uploads one multipart request for preview. It renders the returned totals, sampled change groups and validation warnings, with row numbers when supplied. Confirmation requires attesting to the complete export and manual PharmaCare reconciliation. The browser resends the same File with SHA-256, expected inventory revision and an import UUID. A stale response requires a new preview and acknowledgement. An uncertain confirmation blocks another import until the exact attempt can be retried. Files and attempts never persist to browser storage.

A confirmed import displays the server's result before cache refresh. Inventory uses the existing revision-based snapshot replacement and retains the previous committed cache if download or validation fails. The retry action only retries sync. History uses one paginated request when opened and one detail request when expanded. In the isolated browser run, a changed import used one preview POST, one confirm POST, one combined revision GET and one inventory snapshot GET. No customer or dashboard calls were caused by the import.

The default file limit is 3,500,000 bytes. If backend STOCK_IMPORT_MAX_BYTES changes, keep VITE_STOCK_IMPORT_MAX_BYTES aligned. The backend caps the file at 4,000,000 bytes and reserves 65,536 bytes of multipart overhead. Both are below Vercel's default 4.5 MB request limit. Production deployment was not exercised.

## Printable order documents

The protected /orders/:id/invoice route is available from order details after confirmation, Order History and both Billing views. It loads one authenticated invoice-data request when the document is absent or stale. Printing a ready document uses window.print() and makes no API request. The browser can save the result as PDF where supported.

The document uses the supplied screenshot's white, monochrome header, metadata, item table and totals layout. Customer details, product names, packing, MRP and totals come from backend snapshots. The document labels cancelled orders prominently and shows a PharmaCare bill reference and reconciliation warning when returned. It is an order document. The official tax invoice remains in PharmaCare. The source did not include a business logo, address, phone number or registration details.

The account-scoped query stays in memory. Order edits, status changes, cancellation and reconciliation invalidate it for the affected order. A known newer revision, connection interruption, retrieval error or stale result prevents printing until the preview is refreshed. Logout clears the query with the rest of the authenticated cache.

The dedicated print stylesheet uses A4 portrait and 13 mm margins. It hides the shell and controls, repeats table headers, keeps rows together where possible and keeps totals and footer together. Edge produced nine A4 pages for a synthetic 120-line document. PDF inspection found all rows inside the printable area, repeated headers and one grand total. Mobile browser preview was tested at narrow viewports. Native mobile and installed-app printing depend on the browser and OS.

## Installation and updates

The production app offers installation and deferred updates through Account. See [PWA.md](PWA.md) for platform instructions and [DEPLOYMENT.md](DEPLOYMENT.md) for production preview and Vercel configuration.

## Isolated workflow test

Set `MARUTI_BUSINESS_WORKFLOW=1` and run `npm run test -- stock-import.spec.ts -g "two users share"` from `frontend/`. The workflow uses a dedicated fixture because it changes inventory and order state.
