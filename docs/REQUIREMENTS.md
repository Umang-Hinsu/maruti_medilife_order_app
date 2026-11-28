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
- Confirm image naming convention, mapping, hosting and mobile access. A local Windows path is not directly accessible from a remote mobile browser.
- Proposed: use a placeholder when an image is missing.

## 5. Orders and billing

Customers are medical stores or other businesses. All authenticated users may manage these records. Each customer has a required business name and optional contact person, mobile, address, city and GSTIN. Duplicate candidates generate warnings. Deactivation keeps the customer and their historical order references, while new order selection uses active customers. Customer records and cache refreshes are independent of Excel imports.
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
