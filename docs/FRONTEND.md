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

The desktop sidebar appears at 64rem and above. Smaller viewports use a fixed bottom bar with Dashboard, Products, Customers, Orders and More. Billing, Stock import and Data synchronization are available under More and in the desktop sidebar. Install App remains in Account. Navigation items and the protected route list share src/app/router/navigation.ts. React Router handles active link announcements, nested order pages and browser history. Route changes do not fetch inventory or trigger API calls from the shell.

## Data synchronization

The protected `/sync` screen holds the catalog refresh action, overall status, latest successful version check and separate Inventory and Customers panels. Counts come from validated local records and include zero-stock active products. A zero count means a valid empty dataset. Each panel shows its own last update and, when recorded, the last snapshot download. The setup can show partial success or an unavailable dataset without hiding still-valid data.

Refresh data reuses one in-flight operation and checks both server revisions together. It downloads only changed or incomplete datasets. Automatic checks still run on authenticated startup, reconnect and visible resume when due. Normal screens show contextual warnings with a link to Data synchronization when needed. Stock import still reports its progress and outcome. The Product images panel shows current cached thumbnails, missing thumbnails, full-size entries and measured response-body bytes. Manually download missing thumbnails or clear downloaded images independently of catalog refresh. The optional storage persistence request is user-initiated.

PageContainer and PageHeader provide the shared page frame. Shared UI includes page states, the connection banner, buttons, labeled form inputs, status badges and a native confirmation dialog with keyboard cancellation and default focus on Cancel. The dashboard displays the three approved summary counts through one query. The Products route includes the active company filter.

Safe-area insets pad the header, content and fixed bottom bar. The layout reserves bottom space so controls remain reachable when scrolling. On short mobile viewports the bar yields while a text field is focused. The connection banner uses browser and API reachability and offers a manual health check after a transport failure. Online-only order operations keep their existing API guard.

## Live dashboard

The home route loads one shared responsive dashboard. On mobile, the blue, amber and green cards stack. Desktop shows a three-card row and the four quick actions present in the PC screenshot. The screen does not show recent orders. The visual references are docs/design/mobile/Screenshot 2026-11-06 100136.png and docs/design/desktop/Screenshot 2026-11-29 123202.png. Colors and spacing were matched from those screenshots. The dashboard retains the existing navigation and account control and uses Lucide in place of the missing logo export.

The Axios client requests GET /api/v1/dashboard/summary with no date parameters, so counts are all-time. PostgreSQL counts both users and excludes cancelled orders. TanStack Query keys the summary by account, keeps it in memory with a 30-second stale time, deduplicates requests, checks stale data on focus, and refetches after reconnect or count-changing order mutations. Opening the dashboard with stale or absent data uses one summary call. The browser tests observed zero extra calls when reopening within the fresh window and one request shared by three concurrent consumers.

Initial requests show skeletons. Confirmed zero counts show an empty-state message. Requests that fail can be retried, and previous totals are explicitly labeled during a connection interruption or failed refresh. Pending Billing and Billed lead to the existing Orders route with a status query. The Orders history applies those status filters. Total Bills is static because the current order list has no combined non-cancelled status filter.

Feature code can call invalidateDashboardSummary after a confirmed count-changing write. The existing order submission helper handles confirmation, cancellation, status transitions and reconciliation that cancels an order. Customer updates, inventory changes and edits that preserve order status leave the dashboard query unchanged.

## Products and companies

Products renders compact stock rows below 64rem and a desktop table from 64rem. Product search and company filtering use IndexedDB and stay selected when returning from details. Thumbnails have fixed square bounds, lazy loading, aspect-ratio containment and a placeholder for missing or broken references. The chevron opens the protected `/products/:id` route. Clicking a loaded image opens the full-screen viewer independently.

Local searches match case-insensitive substrings in the product or company name. The company filter uses the companyId index, and a missing company falls back to All companies. With a warm cache, browsing, searching and filtering send zero catalog requests. Manual refresh with a changed inventory revision checks the combined version and downloads the inventory snapshot.

Details read the product and company by ID from the verified inventory cache. Catalog fields are read-only. The image picker compresses JPEG, PNG and WebP to a temporary WebP preview. It reports dimensions, sizes and progress before explicit online Add or confirmed Replace and Remove actions. Retry an uncertain request with the original mutation ID and review the latest saved image after a version conflict. Pending writes and local selections guard PWA updates. Legacy images use the configured static base. Managed images use shared lazy 120 px CDN thumbnails and open a 1200 px variant on demand. See [Image management](IMAGE_MANAGEMENT.md).

## Customer management

The protected Customers route renders list rows on mobile and a table on desktop. The mobile and desktop customer screenshots guided the layouts, with shared native dialogs for details, forms and confirmations. Dedicated form and details designs, DESIGN.md and original assets were unavailable. Customer details and lists show Party Name and any saved Address.

Active browsing and the reusable CustomerSelector use Dexie. Party Name search runs locally and makes zero API requests. The selector shows Party Name and Address when available. A details or edit dialog can read the full record with one GET. Inactive customers use the paginated server endpoint only when the inactive view is opened. The selector emits the chosen customer UUID and clears a selection removed from the active cache.

Create and edit require Party Name and accept an optional Address textarea as the only inputs, using the same field limits as the backend. A failed request preserves the form. Edit sends only modified fields. The backend reports possible duplicates after saving. The screen shows matched fields and lets the user inspect returned matches. Deactivation requires confirmation and leaves historical orders available. Restore reactivates the same record. Each write uses one API mutation and applies the returned revision through the existing sync service. The inactive list revalidates after restoration. A revision gap uses the combined version check and customer snapshot. The backend has no optimistic edit precondition, so simultaneous customer edits are governed by the existing API.

Previously verified users can browse active cache records during a connection interruption and see a stale-data message. Create, edit, deactivate and restore require connectivity. Customer records and query data clear on logout.

Inactive customers use the same card layout on mobile and desktop. Each card shows the store icon, Party Name, optional Address and Inactive badge, with a centered outlined Restore button on the right. Restore shows progress and blocks duplicate submissions while the existing online request is pending. After backend confirmation, the customer revision updates IndexedDB and the inactive list reloads. Pagination controls appear for multiple pages, and restoring the last customer on a later page returns to the previous page. An empty list shows “No inactive customers”.

## Order creation, editing and cancellation

The protected routes /orders/new, /orders/:id and /orders/:id/edit use the shared shell. The mobile order and order detail screenshots guided the stacked layout. The desktop order and details screenshots guided the split entry view and order summary. Original assets and DESIGN.md were unavailable. Batch, expiry and billing controls shown in the references are outside this phase. Order history and billing are documented below.

New Order opens an autocomplete dropdown after the user types a Party Name query. It matches partial names case-insensitively against active customers in the IndexedDB snapshot and shows up to five rows at a time. A selected customer shows Party Name, optional Address and a Change customer action. Create customers from the Customers screen. Edit Order uses the saved customer snapshot and preserves the original customer identity.

Order entry reuses inventory search, company filtering and the shared product thumbnail. The quantity dialog shows stock, current quantity, the applicable limit and a preview amount. Add merges quantities by product UUID and Edit quantity replaces that line's quantity. Quantities must be positive whole numbers within stock and the server's integer limit. Remove is a separate action and Cancel leaves the draft as entered. New orders can add at most current stock minus the quantity already in the draft. Edits compare only increases above the saved quantity with current stock. The backend determines restoration separately from the saved deduction and current import generation. Lines and notes live in memory. Historical lines preserve saved MRP, and unsaved lines require explicit review if the current MRP changes. Preview calculations use BigInt paise.

Order entry observes the existing revision-aware inventory cache. A confirmed stock conflict refreshes that cache, preserves draft quantities and highlights lines that need correction. The backend remains authoritative for stock, MRP, order revision and cross-import reconciliation.

The server confirms the order number, status, snapshots and final amounts. Submissions use one mutation request normally. An uncertain response freezes the draft and offers a retry with the original payload and UUID. Normal navigation warns before discarding an unfinished draft. Form state is cleared on logout. Order details display the recorded snapshots. A billed edit or cancellation can require external PharmaCare reconciliation. The frontend displays that flag and leaves billing references intact.

The confirmation message, order details, edit screen, Orders and Billing lists, and printable document show the server's order number. Legacy numbers remain readable and can wrap in narrow layouts. Navigation and mutations use the UUID, and search continues to use the paginated server endpoint.

Cancellation asks for confirmation. If the API reports cross-import ambiguity, the app requires explicit quantities and a reason for the audited reconciliation endpoint. The request uses the returned order revision and import generation. Inventory changes apply through the existing revision-aware cache, and order and dashboard queries invalidate after confirmed changes. Browser verification against the isolated backend observed one POST for confirmation, one PATCH for editing and one POST for cancellation. Cached stock moved from 5 to 3 to 2 and back to 5. Local search and quantity changes made zero API requests.

Run the isolated browser order flow with MARUTI_LIVE_ORDERS=1 and npm run test --prefix frontend -- orders-flow.spec.ts. This starts a fresh disposable fixture so revision changes do not affect the baseline synchronization tests.

## Billing and order history

The protected /orders and /billing routes share a paginated query, clickable mobile cards and a compact desktop table. Cards link to Order Details by UUID and show order number, party name, Indian date and time, status and amount. Search waits 300 ms after typing and matches order number, historical party name or external bill reference on the server. Status is visible in Orders. Customer, date range and reconciliation filters open in a dialog and display a summary when applied. Filters reset pagination and stay in the URL. Date filters use Asia/Kolkata day boundaries. One request loads up to 25 orders. Previous and Next are hidden on single-page results. Billing uses Pending and Billed tabs and links to cancelled orders requiring reconciliation.

Order Details uses historical customer and item snapshots and authoritative stored amounts. For product thumbnails, it reads current image references in one local IndexedDB transaction and falls back to placeholders. Desktop places ordered products and totals side by side. Mobile stacks the totals and primary actions after the products, above the existing navigation. Pending orders emphasize Mark as billed and offer View order document. Billed and cancelled orders emphasize View order document. The three-dot popover offers applicable actions, including Edit, Status history, Reopen for billing and a separated Cancel action. Status history fetches only when its dialog is opened and displays transitions, actor, Indian timestamp, revision, reasons and billing references.

Billing forms use the existing order revision and mutation UUID. Mark as billed confirms the manual PharmaCare step and accepts the existing optional bill reference and notes. Reopening preserves the bill reference and can capture a reason. The reconciliation warning and acknowledgement are visible on the details screen, including for flagged cancelled orders. Acknowledgement requires a reason and explicit confirmation.

Billing status changes invalidate affected order views, status history and dashboard counts. Acknowledgement refreshes affected order lists and details. Billing writes do not request or update inventory. Unsure outcomes retain the exact original payload in memory for a safe retry. Concurrent status conflicts require reviewing the server's latest order. Previously loaded results are marked as potentially outdated during a connection failure, and offline actions remain disabled.

The mobile and desktop Order History screenshots guided both routes. There was no standalone billing reference, DESIGN.md or original asset export. Summary widgets remain on the dashboard. Isolated browser tests measured one list request per filter or uncached page, one status mutation per confirmation and no inventory requests triggered by billing.

## Excel stock import

The protected /stock-import route supports an accessible file picker and drag-and-drop. The selected workbook stays in memory. Extension and file-size checks are preliminary, and the API validates workbook bytes, rows, identities and totals. The mobile and desktop import screenshots guided the blue drop zone, confirmation and desktop guide. Dedicated preview and history designs, DESIGN.md and original assets were unavailable.

The frontend uploads one multipart request for preview. It renders the returned totals, sampled change groups and validation warnings, with row numbers when supplied. Confirmation requires attesting to the complete export and manual PharmaCare reconciliation. The browser resends the same File with SHA-256, expected inventory revision and an import UUID. A stale response requires a new preview and acknowledgement. An uncertain confirmation blocks another import until the exact attempt can be retried. Files and attempts never persist to browser storage.

A confirmed import displays the server's result before cache refresh. Inventory uses the existing revision-based snapshot replacement and retains the previous committed cache if download or validation fails. The retry action only retries sync. History uses one paginated request when opened and one detail request when expanded. In the isolated browser run, a changed import used one preview POST, one confirm POST, one combined revision GET and one inventory snapshot GET. No customer or dashboard calls were caused by the import.

The default file limit is 3,500,000 bytes. If backend STOCK_IMPORT_MAX_BYTES changes, keep VITE_STOCK_IMPORT_MAX_BYTES aligned. The backend caps the file at 4,000,000 bytes and reserves 65,536 bytes of multipart overhead. Both are below Vercel's default 4.5 MB request limit. Production deployment was not exercised.

## Printable order documents

Open the protected /orders/:id/invoice route from Order Details, including after navigating from Orders or either Billing tab. It loads one authenticated invoice-data request when the document is absent or stale. Printing a ready document uses window.print() and makes no API request. The browser can save the result as PDF where supported.

The document uses the supplied screenshot's white, monochrome header, metadata, item table and totals layout. Customer details, product names, packing, MRP and totals come from backend snapshots. The document labels cancelled orders prominently and shows a PharmaCare bill reference and reconciliation warning when returned. It is an order document. The official tax invoice remains in PharmaCare. The source did not include a business logo, address, phone number or registration details.

The account-scoped query stays in memory. Order edits, status changes, cancellation and reconciliation invalidate it for the affected order. A known newer revision, connection interruption, retrieval error or stale result prevents printing until the preview is refreshed. Logout clears the query with the rest of the authenticated cache.

The dedicated print stylesheet uses A4 portrait and 13 mm margins. It hides the shell and controls, repeats table headers, keeps rows together where possible and keeps totals and footer together. Edge produced nine A4 pages for a synthetic 120-line document. PDF inspection found all rows inside the printable area, repeated headers and one grand total. Mobile browser preview was tested at narrow viewports. Native mobile and installed-app printing depend on the browser and OS.

## Installation and updates

The production app offers installation and deferred updates through Account. See [PWA.md](PWA.md) for platform instructions and [DEPLOYMENT.md](DEPLOYMENT.md) for production preview and Vercel configuration.

## Isolated workflow test

Set `MARUTI_BUSINESS_WORKFLOW=1` and run `npm run test -- stock-import.spec.ts -g "two users share"` from `frontend/`. The workflow uses a dedicated fixture because it changes inventory and order state.

## Phase 25D image navigation

Pending image results allow the user to navigate and return to the product to retry the original operation. Login changes discard the browser memory used for the retry. The backend journal remains authoritative.
