# Maruti Medilife — REST API v1

Base path `/api/v1`. Stock-import uploads use multipart/form-data. Other requests use JSON where applicable. Protected routes accept bearer JWTs. All authenticated users have equal access. Login uses credentials, refresh and logout use the refresh cookie, and health is public.

| Method | Path | Purpose |
|---|---|---|
| GET | /health | Public process liveness, returns `{"data":{"status":"ok"}}` |
| POST | /auth/login | Authenticate existing user |
| GET | /auth/me | Current user |
| POST | /auth/refresh | Rotate refresh token and issue a new access JWT |
| POST | /auth/logout | Revoke the session and clear its cookie |
| GET | /companies | Alphabetical company list and active product counts |
| GET | /companies/:id | Company details and active product count |
| GET | /products | Search/filter/paginate active products |
| GET | /products/:id | Product details |
| PATCH | /products/:id/image | Update legacy image path |
| POST | /products/:id/image | Add or replace a managed image |
| DELETE | /products/:id/image | Remove the current image |
| GET | /inventory/version | Current inventory revision and update timestamp |
| GET | /inventory/snapshot | Consistent catalog snapshot for IndexedDB |
| POST | /stock-imports/preview | Upload ProductLedger.XLS and preview changes |
| POST | /stock-imports/confirm | Confirm a complete snapshot after manual reconciliation |
| GET | /stock-imports | Paginated successful import history |
| GET | /stock-imports/:id | Successful import by record UUID |
| GET | /customers | Customer list/search |
| GET | /customers/version | Customer revision and update timestamp |
| GET | /customers/snapshot | Consistent active customer cache snapshot |
| GET | /customers/:id | Customer details |
| POST | /customers | Create customer |
| PATCH | /customers/:id | Update customer |
| DELETE | /customers/:id | Deactivate customer |
| PATCH | /customers/:id/restore | Reactivate customer |
| GET | /sync/version | Combined inventory and customer revisions |
| GET | /orders | Filtered order history |
| POST | /orders | Create order |
| GET | /orders/:id | Order details |
| PATCH | /orders/:id | Edit items or notes |
| POST | /orders/:id/cancel | Cancel and restore applicable stock |
| POST | /orders/:id/reconcile | Resolve ambiguous cross-import stock restoration |
| PATCH | /orders/:id/status | Mark billed or reopen for billing |
| GET | /orders/:id/status-history | Paginated status transitions |
| GET | /orders/:id/invoice | Structured application order document |
| POST | /orders/:id/billing-reconciliation/acknowledge | Acknowledge completed external billing reconciliation |
| GET | /dashboard/summary | Total bills, pending billing, billed |

## Contracts
Successful JSON responses wrap the result in `data`. Paginated lists also return `pagination`. Errors include `error.code`, `error.message` and optional `error.details`. Invalid workbooks return additional validation data at the top level. JSON bodies are limited to 100 KiB. The API uses 400 for invalid input, 401 for missing or invalid authentication, 403 for CSRF rejection, 404 for missing resources, 409 for conflicts, 413 for oversized bodies, 415 for unsupported media on upload routes or unsupported JSON encodings, 422 for invalid workbooks, 429 for login throttling, and 503 for oversized snapshots. API responses disable shared caching. Unexpected errors return a generic 500 response.

## Catalog and synchronization

- Company list and detail accept `active=true|false|all`, defaulting to true. Each company returns `id`, `name`, `active` and `activeProductCount`. Inactive companies have zero visible active products.
- Product list accepts `search` for a case-insensitive name substring, `packing` for a case-insensitive packing substring, `companyId` for a company UUID, `stock=in-stock|out-of-stock|all`, `active=true|false|all`, and `page` and `limit` (defaults 1 and 25, maximum limit 100). Pagination returns `page`, `limit` and `hasMore`. Zero-stock products are included by default. Product details accept the same activity filter. A product is visible as active when both the product and its company are active.
- Product list and detail return `id`, `companyId`, `companyName`, `name`, `packing`, `stockQuantity`, `mrp` as decimal text, `imagePath`, nullable `imageUrl`, decimal-text `imageVersion`, nullable `imageUpdatedAt`, `active`, `companyActive`, `createdAt` and `updatedAt`. Both lists sort alphabetically with stable tie breakers. Invalid queries and IDs return 400. Missing or filtered-out detail records return 404.
- PATCH /products/:id/image accepts only `{ "imagePath": "images/example.png" }` or `{ "imagePath": null }`. Paths may start with one slash and contain ASCII letters, digits, dots, hyphens, underscores and slash-separated segments, up to 512 characters. Dot segments, encodings, URLs, traversal and reserved managed namespaces are rejected. The response includes `id`, image metadata and both inventory revisions. Setting the same path retains both revisions. Managed rows return 409 with `MANAGED_IMAGE_REQUIRES_IMAGE_WORKFLOW`.
- GET /inventory/version returns `inventoryRevision` as decimal text and `updatedAt`. GET /inventory/snapshot returns `inventoryRevision`, `snapshotAt` from the same revision row, active companies (`id`, `name`), and active products (`id`, `companyId`, `name`, `packing`, `stockQuantity`, `mrp`, `imagePath`, `imageUrl`, `imageVersion`, `imageUpdatedAt`). The representation uses the `inventory-v3-` ETag prefix. Provider file IDs stay internal.
- POST accepts multipart `image` (one still WebP, up to 300,000 bytes and 1200 × 1200, with embedded EXIF and XMP rejected), `expectedImageVersion` (decimal text), and `mutationRequestId` (UUID). DELETE accepts the latter two fields as JSON. Both require bearer authentication, the configured frontend Origin and `X-CSRF-Protection: 1`.
- Successful mutations return `id`, `imagePath`, `imageUrl`, `imageVersion`, `imageUpdatedAt`, `previousInventoryRevision` and `inventoryRevision`. Removing an already absent image with its current version leaves both revisions intact. The same caller and payload can replay a committed request. A stale version or request ID reused for a different payload returns 409. For `IMAGE_MUTATION_PENDING` (503), retry the same request ID and payload. A new request from that caller for the same product returns `IMAGE_OPERATION_IN_PROGRESS` (409) while the prior upload is pending. `IMAGE_UPLOAD_UNRESOLVED` (409) requires review before starting a new operation.
- Snapshot ETags use the revision. Send a previously stored snapshot ETag in `If-None-Match` to receive 304 when current. Authentication still applies. Responses are private and no-store, and ETag is exposed to the configured frontend through CORS. The snapshot has a 4,000,000-byte JSON cap and returns 503 `SNAPSHOT_TOO_LARGE` above it.

GET /sync/version returns `{ "data": { "inventoryRevision": "0", "customerRevision": "0" } }` from one combined state query. All revision values are decimal strings. Use it on app open or resume, and download only missing or changed snapshots. See SYNC.md for delta, timeout and cache lifecycle rules.

## Stock import preview

Send a bearer access token and exactly one nonempty multipart file field named `file`. File format is determined from workbook bytes. The response is cache-disabled and preview is read-only.

A 200 response wraps the following fields in `data`:

- `totalCompanies`, `totalProducts` and `totalClosingStock` describe the validated workbook.
- `newCompanies`, `missingCompanies`, `reactivatedCompanies`, `newProducts`, `missingProducts`, `reactivatedProducts`, `changedStock`, `changedMrp` and `unchangedProducts` each include `count`, up to 25 sample `items`, and `truncated`. Items include display labels, the catalog UUID for existing records and the 1-based row where present in the workbook. Display labels longer than 256 characters are abbreviated in samples.
- New entries have no matching catalog identity. Missing entries are active catalog rows absent from the workbook. Reactivated entries are inactive catalog rows present in the workbook. `changedStock` compares current sellable stock to imported closing stock. Stock and MRP changes include `before` and `after`, with MRP represented as a decimal string. A matched product can be counted in both change groups and in reactivated products. Unchanged products are matched active rows with equal stock and MRP.
- `fileChecksum` is hex SHA-256, `inventoryRevision` is a decimal string, and `worksheet` and `workbookFormat` identify the parsed source. `warnings` contains review issues. `validationErrors` is empty for a successful preview.

Invalid workbook content returns 422 with `error.code` set to `INVALID_WORKBOOK` and `data` containing the checksum, warnings, total `validationErrorCount` and up to 100 `validationErrors`. Each issue has `code`, `message` and `row` (null for file-wide issues). Missing or invalid multipart fields return 400, unauthorized requests return 401, oversized uploads return 413, and non-multipart requests return 415. Preview stores no workbook or staging records.

## Stock import confirmation and history

Send `file` (the same workbook bytes), `fileChecksum` (the preview's SHA-256 hex), `expectedInventoryRevision` (the preview's revision as decimal text), and `importRequestId` (a client-generated UUID) as multipart fields. Submitting confirmation attests that the snapshot is complete and the owner has manually reconciled pending orders. The server recomputes the checksum and reparses the workbook.

Confirmation and detail return `{ data }` with `id`, `actorId`, `username`, `importedAt`, `fileName`, `fileChecksum`, `importRequestId`, `baseRevision`, `inventoryRevision`, and numeric `counts`. Counts follow preview categories and add `reportedClosingChanges` for matched products whose recorded closing changed and `stockMovements` for nonzero stock deltas recorded. Revisions are decimal strings. A successful import can retain the same revision if the catalog and stock are identical.

Retry with the same request UUID, user, filename, workbook bytes and expected revision to receive the original result. Changed payloads using an existing UUID return 409 `IMPORT_REQUEST_CONFLICT`. A checksum mismatch or stale revision returns 409 `CHECKSUM_MISMATCH` or `STALE_INVENTORY_REVISION` and requires a new preview. Structural validation failures use the preview error format.

List history by `?page=1&limit=20` (limit up to 100). Results are newest first and include `pagination` with `page`, `limit`, and `hasMore`. Detail uses the record `id`, with 404 for missing records.

## Customers

- All customer routes require a bearer access token and use private, no-store responses.
- GET /customers accepts `active=true|false|all` (default true), `search`, `page` (default 1) and `limit` (default 25, maximum 100). Search matches literal substrings in party name. Rows include `id`, `name`, `address`, `active` and `updatedAt`.
- GET /customers/:id also returns `createdAt`. POST accepts required `name` (Party Name) and optional `address`, and returns 201. Blank or null address is stored as null. PATCH updates supplied fields and can clear the address. Customer creation is independent of inventory imports.
- Create and update return authoritative customer data, revision numbers and possible duplicate warnings based on party name. Validation failures return 400 with field details. Missing UUIDs return 404 and malformed UUIDs return 400.
- DELETE and restore return the resulting record. Repeating the same lifecycle change retains its update timestamp. For new order selection, use the default active list.
- Customer mutations include `previousCustomerRevision` and `customerRevision` alongside `data`. An unchanged patch or lifecycle action returns the same value for both.
- GET /customers/version returns `customerRevision` and `updatedAt`. GET /customers/snapshot returns `customerRevision`, `snapshotAt` and all active `customers` in the compact list format. Snapshots are consistent with their revision and use private, no-store caching, a customer-specific ETag and bodyless 304 on a match. Both snapshot types have a 4,000,000-byte cap.

## Online orders

- All order routes require bearer authentication. POST /orders accepts `mutationRequestId` (UUID), `customerId`, `items` (1–200 unique `productId` entries with positive integer `quantity` and decimal string `expectedMrp`) and optional `notes`. It returns 201 and creates a PENDING_BILLING order after validating current stock and MRP.
- PATCH /orders/:id accepts `mutationRequestId`, integer `expectedOrderRevision` and at least one of `notes` and `items`. If present, items replaces the full set. Omission removes a line and cancellation handles removal of the entire order. Existing items keep their MRP snapshot. Newly added items require `expectedMrp`.
- POST /orders/:id/cancel accepts `mutationRequestId`, `expectedOrderRevision` and optional `cancellationReason`. Pending and billed orders can be edited or cancelled. Cancellation retains the last order lines and totals. Edits retain the order status. Line additions, removals or quantity changes on a billed order and cancellation of a billed order set `billingReconciliationRequired`. A notes-only edit preserves the existing flag.
- POST /orders/:id/reconcile accepts `mutationRequestId`, `expectedOrderRevision`, decimal string `expectedStockImportGeneration`, a `reason`, `restorations` with one `{ productId, quantity }` per ambiguous product, and `action`. Use `{ kind: "edit", changes: { items, notes } }` or `{ kind: "cancel", cancellationReason }`. Quantity is the explicitly approved restoration from the ambiguous portion and may be zero. The server rechecks both revisions and the bounds before applying the action.
- Mutations return `data.order`, `previousInventoryRevision`, `inventoryRevision` and `affectedProducts` with current stock quantities and effective activity. Replay a timed-out request with the same UUID and normalized payload to get the original response. A reused UUID with different parameters or actor returns 409 `IDEMPOTENCY_CONFLICT`.
- GET /orders accepts `search` (order number, historical customer name or external bill number substring), `customerId`, `createdBy`, `status`, `billingReconciliationRequired=true|false`, `externalBillNumber` (case-insensitive exact match), inclusive ISO timestamp bounds `from` and `to` for orders and `billedFrom` and `billedTo` for the latest billing timestamp, `sort=newest|oldest`, `page` (default 1) and `limit` (default 25, maximum 100). It returns headers and pagination. GET /orders/:id returns historical customer and item snapshots. Totals and inventory revisions use decimal strings. Order revisions use integers.
- Conflicts include `INSUFFICIENT_STOCK` with product ID and available quantity, `PRICE_CHANGED` with expected and current MRP, inactive customer/product, cancelled order, stale order revision and `STOCK_RECONCILIATION_REQUIRED`. A reconciliation conflict lists the order revision, stock import generation and ambiguous restoration quantity per product. The failed operation commits no changes.

## Billing and order documents

- PATCH /orders/:id/status accepts `targetStatus` (BILLED or PENDING_BILLING), UUID `mutationRequestId`, integer `expectedOrderRevision` and optional `reason`. For BILLED, it also accepts optional `externalBillNumber` and `billingNotes`. Billed marks record the authenticated actor and timestamp. Reopening retains the last known reference on the order. A later billed mark records its own metadata while prior references remain in status history. A same-status change, stale revision or attempt to reopen a cancelled order returns 409. Cancel through the cancellation endpoint.
- POST /orders/:id/billing-reconciliation/acknowledge accepts `mutationRequestId`, `expectedOrderRevision` and a required `reason`. It records the actor and reason in the mutation audit and clears a set reconciliation flag. It is available for cancelled orders with the flag set. Responses use the order mutation envelope. Billing and acknowledgement responses have an unchanged inventory revision and empty `affectedProducts`.
- GET /orders/:id/status-history accepts `page` and `limit` with the same defaults as order history. It returns newest transitions first with `previousStatus`, `newStatus`, `changedBy` (UUID and username), `changedAt`, `reason`, `billingReference` and `orderRevision`. Cancellation is recorded here too.
- GET /orders/:id/invoice returns `businessName`, `documentType: "ORDER_DOCUMENT"`, `officialTaxInvoice: false`, `orderNumber`, `orderDate`, historical `customer`, `items` with product and company names, packing, quantity, snapshot MRP and line total, `totalQuantity`, `totalAmount`, `status` and optional external bill reference. It also returns orderRevision and billingReconciliationRequired from the same read-only order snapshot. It uses saved order values, with no tax calculation.

## Dashboard summary

GET /dashboard/summary requires bearer authentication and returns private, no-store JSON.

```json
{"data":{"totalBills":12,"pendingBilling":5,"billed":7}}
```

Counts reflect the current statuses of orders created by either user. Total bills is the sum of pending billing and billed orders. Cancelled orders are excluded and empty results return zero for each count.

Optional `from` and `to` accept YYYY-MM-DD calendar dates in Asia/Kolkata. The range compares the order creation timestamp to midnight at the start of `from` (inclusive) and midnight after `to` (exclusive). Either bound can be omitted and omitting both returns all-time counts. Malformed dates and reversed ranges return 400 `INVALID_DATE_RANGE`.

## Authentication contracts

- Login accepts JSON with username and password. A successful response contains data.accessToken, data.expiresIn (900 seconds) and data.user (id and username). Invalid credentials and inactive users receive the same 401 response. Login allows 10 attempts per IP in 15 minutes and returns 429 with Retry-After when limited.
- Send `Authorization: Bearer <accessToken>` to GET /auth/me. It returns id and username for an active user with a valid session.
- All three authentication POST routes require the exact configured Origin and header `X-CSRF-Protection: 1`. Use credentialed browser requests to receive and send the refresh cookie.
- Refresh requires a valid cookie. It replaces the stored token hash and returns a new accessToken and expiresIn. The rotated cookie expires at the original seven-day session deadline. Serialize client refresh requests to avoid reusing a consumed cookie.
- Logout returns 204 and clears the cookie. A valid current refresh cookie revokes its session, and subsequent protected requests using that session fail immediately. Coordinate refresh and logout across tabs so logout sends the latest cookie. Auth responses use Cache-Control: no-store.
- Production uses a Secure, HttpOnly, Partitioned `__Host-maruti-refresh` cookie with `SameSite=None`; local HTTP uses a separate HttpOnly Lax cookie. Verify cross-origin cookie behavior in the intended production domains and browsers.

Health, authentication, stock imports, catalog synchronization, customers, online orders, billing status and dashboard summary are implemented.

## Persisted order status

Order status values are enforced by API validation and PostgreSQL migration 0007. The supported values are `PENDING_BILLING`, `BILLED`, and `CANCELLED`.

After migration 0008, successful creation returns the authoritative `orderNumber`, such as `ORD-000001`, alongside the existing UUID. A successful idempotent replay returns the same identifiers. Use the UUID for `/orders/:id` routes. Existing numbers continue to appear in the API and printable document. The paginated `search` parameter accepts full numbers, numeric substrings such as `000001`, and legacy number text. The external PharmaCare bill number remains a separate field.

## Phase 25D customer and reset contracts

Customer APIs accept Party Name and optional Address. Order and document customer snapshots contain the historical name and optional address. Customer snapshots use the customers-v3 validator. Inventory snapshots include resetRevision, a decimal string separate from the normal inventory revision. It advances when an authorized testing-data reset invalidates retained product images.
