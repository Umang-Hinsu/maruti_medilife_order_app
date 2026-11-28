# Maruti Medilife — IndexedDB synchronization

Phase 11 delivers the backend contracts. Dexie stores, request scheduling and browser coordination are for the frontend phase.

## Storage and authority

| Dexie table | Primary key | Secondary indexes or metadata |
|---|---|---|
| companies | id | Normalized name if needed for sorting |
| products | id | companyId, normalizedName |
| customers | id | normalizedName |
| sync_metadata | key | Separate inventory and customer revisions, ETags, completeness flags, refresh timestamps and a local cache epoch |

The inventory snapshot includes active companies and active products with stock, MRP and image paths. It includes active products at zero stock. The compact customer snapshot contains the active selection fields id, name, contactPerson, mobile, city, active and updatedAt. Fetch full details when needed for address or GSTIN. Keep IndexedDB limited to inventory and customers. Keep authentication tokens out of IndexedDB and use PostgreSQL to validate actual stock, price and customer eligibility online.

## First login, opening and resuming

1. Authenticate before accessing application caches. Open an account-scoped Dexie cache. Download any missing complete snapshot on first login.
2. On app open, resume after a configurable stale period, or explicit refresh, GET /api/v1/sync/version. Compare the two decimal revisions separately. Fetch only the missing or changed snapshots. Use TanStack Query to deduplicate requests per account and dataset. Browse, search and filter locally once cached.
3. Send a stored snapshot ETag only when a corresponding complete cache exists. A 304 has no body and leaves the cache unchanged. If the local data is absent despite a 304, retry without the ETag.
4. Install each complete snapshot and its revision, ETag and timestamp in one Dexie transaction. Read current metadata inside that transaction. Compare revisions as BigInt and discard responses older than the cached revision. Use the revision in the snapshot response, which can be newer than the earlier version check.

## Mutation responses

- Order create, edit, cancel and stock reconciliation return previousInventoryRevision, inventoryRevision and affectedProducts. With a complete cache at the previous revision, update affected quantities and remove inactive rows. Refresh if an expected active row is absent. Billing and notes-only mutations leave inventory unchanged.
- Image updates return the same revision pair and product ID and image path. Patch the path only on an existing cached row. Inactive products stay out of the cache.
- Excel confirmation returns baseRevision and inventoryRevision. If the revision advanced, refresh the full inventory snapshot because the result contains counts rather than a complete catalog delta.
- Customer mutations return previousCustomerRevision and customerRevision next to data. Project active rows into the compact customer fields and remove inactive rows. Customer edits never change inventory revision.
- Apply a delta only if the local cache is complete at exactly the previous revision. If it is already at the resulting revision, there is nothing to apply. In every other case request the relevant snapshot. Do not overwrite newer local data with an older response, including a replayed mutation result. Failed or aborted requests never update revisions.
- Order creation, editing and cancellation require connectivity. Keep an interrupted order form only in memory and explicitly retry uncertain requests with the same mutation UUID. Do not automatically retry an uncertain customer creation since it has no request UUID.

## Multiple tabs and logout

Place the revision check and row changes in the same Dexie write transaction, including the metadata store, so tabs cannot install partial or out-of-order updates. Scope requests to an authenticated cache epoch. On logout, coordinate tabs with BroadcastChannel or an equivalent browser signal, invalidate the epoch, abort requests, remove cached inventory and customers, and clear authentication-related state. Perform the epoch check inside every cache write transaction so a late response from a previous session cannot repopulate cleared data. Gate all cache reads on the current authenticated account and epoch, including when a suspended tab wakes up. Use TanStack Query account scoping and clear its affected entries on logout.

## Request strategy and size

| Endpoint | PostgreSQL reads including authentication | Transaction control on Neon |
|---|---:|---|
| Inventory version, customer version or combined version | 2 | None |
| Inventory snapshot, 200 | 4 | BEGIN and COMMIT |
| Customer snapshot, 200 | 3 | BEGIN and COMMIT |
| Either snapshot, 304 | 2 | BEGIN and COMMIT |

The combined endpoint uses one cross-join of the two singleton rows plus the standard session lookup. The inventory snapshot uses bulk company and product reads. The customer snapshot uses one active-customer read. Authenticated snapshots use private, no-store responses and bodyless 304s.

Measured uncompressed JSON envelopes in disposable PostgreSQL were 68,378 bytes for the real workbook's 10 companies and 323 products, and 19,977 bytes for 100 synthetic active customers. Each snapshot is capped at 4,000,000 bytes below Vercel's 4.5 MB buffered response limit. If growth reaches the cap, add cursor pages tied to one revision and atomically replace the cache after all pages arrive.

Use locally cached company, product and customer data for browsing, filters, search and product details where available. Use the dashboard endpoint with TanStack Query. Order and billing mutations use the API. Check cache freshness at the lifecycle events above without continuous polling.

[Vercel Function limits](https://vercel.com/docs/functions/limitations)

