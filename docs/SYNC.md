# IndexedDB synchronization

PostgreSQL remains authoritative. The frontend uses a versioned Dexie database named `maruti-medilife` after authentication is verified. Schema version 2 upgrades the existing database in place. Legacy rows are discarded during upgrade because they lack an ownership epoch and completeness counts.

| Table | Primary key | Indexes and contents |
|---|---|---|
| companies | Backend UUID | normalizedName. Active companies only. |
| products | Backend UUID | companyId, normalizedName, compound companyId + normalizedName. Active products only, including zero stock. |
| customers | Backend UUID | normalizedName. Active compact customer records. |
| sync_metadata | Dataset or owner key | Owner ID and epoch, separate decimal revisions, ETags, snapshot and local sync times, optional local download time, row counts and minimum required revisions for stale datasets. |

Inventory snapshots expose sellable `stockQuantity`, decimal-text MRP and image paths. They omit reported closing stock and per-product timestamps. Membership in the snapshot represents activity. Customer snapshots include Party Name, optional Address and cache metadata. The Dexie upgrade invalidates only the customer snapshot to fetch the revised shape. Order history comes from backend snapshots. Product image binaries and credentials are outside the cache.

Inventory snapshots expose nullable `imageUrl` and `imageUpdatedAt` and decimal-text `imageVersion`. The v3 ETag and Dexie version 4 upgrade mark only inventory for a fresh snapshot, even when the revision is unchanged. Confirmed managed image changes advance the inventory revision only. Workbox image files have their own lifecycle.

## Lifecycle and requests

- After login or session restoration, claim the cache for the verified account. A different owner atomically clears the old rows and receives a new epoch. Open requests check that epoch and an abort signal before reading or writing.
- Call `GET /sync/version` at initialization, on reconnect, on manual refresh and on visible resume after `VITE_CACHE_FRESHNESS_MS` (300000 by default). The two dataset revisions are compared independently as BigInt. Tab-local calls share one request. Web Locks serialize refresh cycles across tabs where supported. There is no polling or route-level cache fetching.
- Download only incomplete, stale or newer datasets. Validate the response before replacement, including UUIDs, decimals, unique IDs, product company references and active customer rows. Replacement and metadata use one Dexie transaction per dataset. A failed download or transaction preserves the prior committed rows. Metadata stores row counts so missing rows trigger a fresh fetch even when the server revision matches.
- Keep the last accepted ETag for a complete snapshot and send it when revalidating. A bodyless 304 is acceptable only when the valid local snapshot still matches the request and satisfies the newest required revision. Otherwise retry without the ETag. Express exposes ETag through CORS. Revisions below the version check or a pending mutation floor cannot overwrite cached rows.
- Already verified sessions can browse valid cached rows through offline or transport failures. Repository results distinguish unavailable data from an empty result and indicate staleness. Authentication still requires the backend. Normal screens show contextual warnings, and the protected Data synchronization screen holds status, times and manual retry.
- The Data synchronization screen observes owner-checked metadata through Dexie. It shows complete dataset counts without a server request. A successful combined response records the version-check time in the session, even if a dataset download fails. Only a committed snapshot body writes a local download time. Deltas and valid 304 responses preserve that time. Existing IndexedDB databases retain their version and data.

## Mutation updates

`src/lib/sync/mutations.ts` accepts backend results and updates only the affected dataset. An atomic transaction applies complete deltas only from the exact previous revision. Replayed results at or below the committed revision are ignored. Otherwise, save a stale revision floor and recover from the latest snapshot.

- Order creation, edits, cancellation and reconciliation can update stock or remove inactive products. An active product missing locally requires a snapshot. No-change billing and notes results keep the cache unchanged. The existing order submission wrapper forwards successful results.
- Image deltas update an existing product reference, version and modification timestamp atomically with the inventory revision. Missing metadata or a revision gap triggers targeted inventory snapshot recovery. Excel import counts require a snapshot when the inventory revision advances.
- Customer creation, editing and reactivation insert or update the active record. Deactivation removes the cached record. The revision pair sits beside the response's customer data.
- A committed delta clears the old snapshot ETag. Cache errors never turn a committed backend order into a failed submission. Stock updates come only from successful live API responses. Order writes remain online only and have no mutation queue.

## Logout and local reads

Logout and confirmed invalidation abort sync, reset state, clear the authenticated TanStack Query cache and remove IndexedDB records for the relevant cache scope. Same-origin storage events handle sign-out and account changes. Transactions check ownership and epoch before committing. Local repository functions check verified identity, ownership and metadata before using ID lookups or case-insensitive prefix indexes. Company-scoped product searches use the compound index. Local search never calls the backend.

## Observed request counts and size

The Edge browser suite used the actual Express API with an isolated PGlite database. Auth requests are separate from these synchronization counts.

| Operation | Sync API requests |
|---|---:|
| First sync with no cache | 3 (one version, two snapshots) |
| Reopen or reconnect with matching cache | 1 (version only) |
| One dataset changed | 2 (version and changed snapshot) |
| Both datasets changed | 3 (version and both snapshots) |
| Indexed local lookup or search | 0 |
| Two tabs refreshing one changed dataset concurrently with Web Locks | 3 total (two versions and one snapshot) |

The initial test cache contained one company, two active products, one active customer and three metadata rows. It measured 1,440 bytes when serialized as JSON, and Edge estimated 73,728 bytes of IndexedDB storage for the test origin, including database overhead. These are fixture measurements. The backend snapshots remain capped at 4,000,000 bytes each.

## Product browsing

The Products screen observes inventory metadata commits with Dexie liveQuery and then reads company options and matching products together under the verified cache owner. Product and company substring searches scan locally, narrowing by the companyId index when a company is selected. Other repository functions continue to provide indexed prefix matching. Product details observe the same metadata commits and read the product and company by key in one scoped transaction. Existing image deltas still use the established delta or snapshot fallback. Versioned image references synchronize independently of downloaded binaries. Inventory revisions alone do not invalidate image files. Logout clears the same existing IndexedDB.

## Customer browsing

The active Customers screen and reusable selector observe customer metadata and use scoped local searches. A customer mutation updates the customer dataset only. Inactive rows are retrieved through the paginated API when requested. The version check and revision-aware customer writes work before the first Excel import.

## Confirmed order changes

The order editor does not write draft quantities or reserve local stock. Create, edit, cancel and audited reconciliation responses feed the existing inventory delta handler. It advances the inventory revision only when the response can be applied to that dataset's previous revision. Dashboard and order queries are updated separately. Order operations never persist a retry queue.

## Billing and history data

Order lists, details and transition history use in-memory TanStack Query state. They clear with authentication on logout. Billing status and acknowledgement do not advance inventory revisions or request inventory snapshots. Actual edits and cancellations still use the existing stock delta path.

## Confirmed stock imports

Preview does not write inventory or cache state. Confirmed imports feed the revision-aware inventory recovery path. A changed revision fetches the authoritative inventory snapshot. An unchanged revision can reuse a valid snapshot. The import result remains visible if cache sync fails. Order drafts retain quantities and expected prices while reacting to changes in the active cache.

## PWA lifecycle

Service worker activation replaces the public shell cache independently of Dexie. Keep the account scope, dataset revisions and catalog rows across app updates. Recheck versions using the existing online synchronization flow. Logout clears account state across tabs while the public shell remains cached.

## Integration verification

The isolated two-user workflow verifies post-import cache installation, customer visibility after login, authoritative stock changes after orders, and account cache teardown on sign-out.

## Product image cache invalidation

Successful inventory snapshots and image deltas compare authoritative image versions and URLs, then publish obsolete variants after the IndexedDB commit. A failed or stale response does not modify image caches. Missing products retain their cached variants during soft deactivation. Stock, MRP, customer and unrelated revision changes leave image caches intact. Manual thumbnail preparation reads the verified catalog and uses only direct public CDN delivery.

Phase 25C repeated the separate revision and ETag checks, stale response checks, cache invalidation and logout teardown. See the [regression report](INTEGRATION_TEST_REPORT.md).

## Phase 25D reset synchronization

Dexie version 5 refreshes the customer store and its validator. Inventory rows, image caches and other account metadata stay in place during this upgrade. The customer snapshot uses the customers-v3 validator. The combined version response publishes resetRevision after a reset so older clients can request the snapshot on upgrade, even if they already cached the inventory revision. An advanced snapshot reset marker clears only the two dedicated product image caches. Ordinary deactivation continues to preserve retained image files.
