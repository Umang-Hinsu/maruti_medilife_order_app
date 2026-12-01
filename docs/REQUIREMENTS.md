# Maruti Medilife — Project Requirements

Status: baseline requirements from project discussions. Proposed behavior and unresolved decisions are explicitly marked. Read alongside `TECH_STACK.md` and root `AGENTS.md`.

## 1. Purpose and scope
Build an installable, responsive PWA for a pharmaceutical distribution business. Office staff import stock from PharmaCare; the salesman visits customers, browses available stock, creates orders and generates invoices/order documents. Office staff track orders and billing. Support at most two users initially. Develop backend first, then frontend.

## 2. Authentication
- Up to two active users are provisioned through a local CLI with bcrypt password hashing. Public registration is disabled.
- Simple login screens on desktop and mobile, authenticated API access and logout.
- All authenticated users have equal access across the application. The application has no roles or role-based permissions.

## 3. Daily stock import
- The only external inventory source is the daily PharmaCare export. Each morning, office staff export `ProductLedger.XLS` from the existing PharmaCare desktop software and upload it to the application.
- The export layout is fixed, but company names, products, stock quantities, MRP and other exported values may change during normal use.
- Discover new companies and products dynamically. Update existing records using verified stable identifiers. Do not hard-code company or product lists.
- Soft-delete missing companies and products after confirming a complete valid snapshot. Reactivate returning entries and preserve IDs, images and order history.
- Proposed: validate and preview imports, report errors, apply valid snapshots atomically, record import history and publish a new inventory revision.
- Do not assume the workbook's exact columns, grouping, data types or identifiers. Inspect the actual file before defining the parser or schema.
- The owner reconciles pending orders before import. Apply exported closing stock without automatic adjustments or order status changes.

## 4. Product catalog and images
- Browse and search products and companies; view current stock and MRP from imported data.
- Product image path is configured once and changed rarely. Daily imports must not overwrite existing image configuration.
- Browse product thumbnails and read-only details from IndexedDB. Missing or failed images use a placeholder. A separate full-screen viewer supports touch and desktop zoom.
- Both authenticated users can add, replace and remove approved product images online. Preview one JPG, JPEG, PNG or WebP up to 5 MB and compress it to still WebP no larger than 1200 × 1200 or 300 KB. Confirm replacement and removal, enforce the saved image version and preserve images through stock imports. See [Image management](IMAGE_MANAGEMENT.md).

## 5. Orders and billing

Customers are medical stores or other businesses. All authenticated users may manage these records. Each customer has a required Party Name and optional Address. Duplicate candidates generate warnings. Deactivation keeps the customer and their historical order references, while new order selection uses active customers. Customer records and cache refreshes are independent of Excel imports.
- Salesman creates orders while visiting customers at the product level.
- Enter quantities and review the order before confirmation. The server must validate current stock and prevent negative quantities or overselling.
- Orders move between pending billing and billed until cancellation. Marking billed confirms external PharmaCare billing. Reopening preserves its audit references. Billing status changes leave stock unchanged.
- The API provides structured application order documents from historical snapshots. Official tax invoices remain in PharmaCare. Dashboard must distinguish pending billing and billed orders.
- Bill-relevant edits and billed cancellations require an audited acknowledgement after external reconciliation.
- Confirm orders online, deduct stock in the same transaction, and price lines as quantity × MRP. Pending and billed orders can be edited or cancelled. Billed changes require external reconciliation.
- Restore current-generation deductions automatically when reducing quantities or cancelling. Require an explicit audited decision for ambiguous restoration of pre-import deductions.
- Preserve historical product and price information in order lines even when catalog data changes.
- No automatic PharmaCare write-back or API integration is assumed; the confirmed input mechanism is manual Excel export/import.

## 6. UI requirements
- Follow approved Figma designs; do not invent replacements or redesign without approval.
- Responsive desktop and mobile layouts, with simple login for both.
- Mobile home/dashboard: only Total Bills, Pending Billing and Billed summary metrics. Use the approved bottom navigation reference.
- Desktop dashboard: do not display recent orders.
- Both dashboards use the same authoritative summary. Total Bills equals Pending Billing plus Billed across both users. Cancelled orders are excluded and optional filters apply to order creation dates in Asia/Kolkata. The default range is all time.
- Provide product browsing, order creation, order tracking and office stock import interfaces according to approved screens.
- Confirm exact navigation and screen details against Figma assets.

## 7. PWA and synchronization
- Installable on supported mobile and desktop browsers.
- Neon PostgreSQL is the authoritative source for inventory and orders.
- Cache product and company information in IndexedDB to reduce network requests during browsing.
- Cache inventory and customers in Dexie with separate revisions. Check both with the combined version endpoint on app open, resumptions after a stale period, or explicit refresh. Refresh only missing or changed data.
- Never trust cached stock when confirming an order. Validate against current database stock within a transaction.
- IndexedDB stores inventory and customer caches. Order mutations require a live API request. Keep an interrupted form open in memory and retry an uncertain result with the same mutation UUID.
- Update data and cache revision atomically. Clear authenticated caches and auth state across tabs on logout. See SYNC.md for the frontend contract.
- Avoid caching credentials or sensitive API responses in shared service-worker caches.

## 8. Nonfunctional requirements
- Keep architecture and operating cost appropriate for two users; minimize unnecessary API/database requests.
- Use React/TypeScript, Express/TypeScript and Neon PostgreSQL per `TECH_STACK.md`.
- Secure credentials and database connections; validate inputs and enforce authorization server-side.
- Preserve historical data, use migrations and test inventory/order consistency, including concurrent orders and repeated imports.
- Target Vercel deployment, subject to commercial-use plan eligibility and platform limits. Do not assume free hosting is permitted for business use.

## 9. Acceptance criteria
- A provisioned user can log in on desktop and mobile; there is no signup flow.
- A valid daily workbook updates existing inventory and adds new companies and products without code changes.
- Invalid imports cannot partially corrupt inventory; repeated submissions are idempotent and the owner reconciles pending orders before import.
- Product image mappings survive stock imports.
- A salesman can create an order and see its billing status; confirmed orders cannot oversell stock.
- Historical order details survive catalog changes.
- Mobile home displays the three specified metrics; desktop dashboard excludes recent orders.
- The app is installable and cached catalog browsing reduces repeated requests while server validation protects stock accuracy.

## 10. Decisions required before implementation
1. Confirm stable product identity for catalog renames.
2. Confirm stock units for order quantities.
3. Confirm any future printable-document presentation and external invoice requirements.
4. Confirm approved Figma screens.
5. Confirm image storage and access.
6. Verify production hosting eligibility and limits.

## 11. Next stage
Review Phase 11 cache synchronization before approving frontend work.

## Frontend authentication

The responsive sign-in form uses username and password for manually provisioned users. It supports password visibility, keyboard submission, field validation and generic invalid-credentials feedback. Routes require a verified session. Temporary connectivity failures remain retryable, and local sign-out prevents automatic restore even when server revocation cannot be confirmed. Both users have equal access.

## Responsive navigation

Data synchronization is available from mobile More and the desktop sidebar. Install App remains in Account. Inventory and customer counts, freshness and a single Refresh data action are shown on the protected sync page. Normal screens retain contextual warnings and Stock import retains its progress and results. Product image download and clearing use the same screen with separate controls. Daily inventory refresh preserves unchanged cached images.

Authenticated mobile and desktop users can reach all existing business routes and sign out through the account menu. The current shell switches to the desktop sidebar at 64rem. Placeholder content provides the three dashboard summary labels only. Final layout and navigation styling require the approved Figma references.

## Local inventory and customer cache

Verified users can browse valid cached inventory and customer records during connection interruptions. Inventory and customer revisions are independent. The application indicates stale or unavailable data and supports retry. All orders and billing operations continue to require the live API.

## Live dashboard scope

The default view shows all-time Total Bills, Pending Billing and Billed from the summary API. Mobile shows only these three statistics. Desktop adds links to Customers, New order, Stock and Order History from the screenshot. Order History is a navigation link. The dashboard shows no recent order records. Date filters and static example values from the screenshots are outside the implemented view.

## Products and companies

The Products screen uses active inventory from the verified user's cache. Company options are dynamic. Search and company selection run locally. Stock, packing and MRP are read-only, and zero quantities remain visible. Product details and image previews are available under the protected product route. Existing image references are retained. ProductLedger.XLS remains the only external inventory source.

## Customer management

The customer screen supports manual creation, edits, soft deactivation and restoration. Party Name is required and Address is optional. These are the only inputs. Creation works before the first inventory import. Active customer browsing and selection use the authenticated cache. Duplicate warnings come from the backend after save. Historical orders retain their customer snapshots.

## Order entry and editing

New orders receive a unique PostgreSQL sequence number with the `ORD-` prefix and at least six digits, starting at `ORD-000001` on a fresh sequence. Existing numbers stay assigned to their orders across editing, billing and cancellation. Gaps are acceptable. UUIDs remain the internal identifiers, and external PharmaCare bill numbers remain separate.

Orders require live confirmation. Active products and customers come from the authenticated local cache. Pending and billed orders can be edited. Cancelled orders remain available as historical records. Historical MRP and customer snapshots are preserved. A cross-import stock reduction can require an explicit, audited restoration decision. An uncertain request can be retried in memory with the same mutation ID and payload.

Order entry uses one searchable active customer list with case-insensitive Party Name matching and optional address. Customers are created from Customers. Adding or editing a product opens a local quantity dialog. Quantities are positive whole numbers within the backend integer limit and the applicable stock allowance. Repeated product UUIDs share one line. A new order can add only the available stock minus its current line quantity. For edits, the backend checks the requested increase above the saved line quantity and uses the import generation and recorded deductions to assess reductions. Synchronized stock and prices can block confirmation until the draft is reviewed. The server validates stock and pricing again in its confirmation transaction.

## Billing and order history

Orders and Billing use clickable mobile cards and compact desktop tables. Orders has status filtering and debounced server search. Advanced filters open in a dialog. Billing uses Pending and Billed tabs and links to cancelled orders requiring reconciliation. Order Details presents saved customer and product information, confirmed totals, and actions appropriate to the status. Pending orders emphasize Mark as billed. Billed and cancelled orders emphasize the saved document. Edit, cancellation, reopening and status history are available from the overflow menu when applicable. Reconciliation remains visible on the detail page until acknowledged.

History is paginated and uses recorded customer and product snapshots. Billing records external PharmaCare work and does not adjust stock. Billed orders may be reopened for billing. Confirmed external corrections can be acknowledged with a reason, including on flagged cancelled orders. Billing never creates a tax invoice, and all mutations use the live API.

## Stock import interface

Import uses an online read-only preview followed by explicit confirmation of the complete PharmaCare export and owner reconciliation. Confirmation replaces stock with exported closing values and updates MRP. Missing records are soft-deactivated and returning identities are reactivated. Historical orders, status and existing image paths are preserved.

## Order documents

Authenticated users can preview and print confirmed orders from historical backend snapshots. Documents identify Pending Billing, Billed or Cancelled and show external billing reconciliation where relevant. Printing is read-only. The order document is separate from the official PharmaCare tax invoice.

## PWA installation and updates

Support standalone installation with the approved Maruti Medilife icon on compatible Android, iOS and desktop browsers. Offer a user-initiated app update only after drafts and unresolved operations are cleared. The public offline shell retains the same authentication and live-write requirements as the online app.

## Release verification

Run isolated two-user integration and confirm the hosted database, authentication and commercial deployment configuration before release. See [Integration test report](INTEGRATION_TEST_REPORT.md).
