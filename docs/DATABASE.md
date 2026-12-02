# Maruti Medilife — Neon PostgreSQL database

Phase 2 implements nine tables and a versioned initial migration. Neon PostgreSQL is authoritative. The Vercel API retains its existing Express entry point and lazily reuses the transaction-capable Neon WebSocket pool through Drizzle.

`0000_initial_schema.sql` was applied to the configured Neon database on 2026-11-27. A read-only check through the pooled connection confirmed all nine application tables, 30 indexes including indexes backing primary and unique keys, 47 primary, unique, check and foreign-key constraints, and one inventory state row at revision zero. The Drizzle journal hash matches the checked-in migration.

Phase 3 applied `0001_authentication.sql` to the same Neon database. The migration removed the obsolete text role column, retained the remaining user fields and username uniqueness, and added the two authentication tables below. Live verification confirmed the migration journal entry and an unchanged user count. The database had zero user records when migrated.

## Tables

| Table | Stored data and invariants |
|---|---|
| users | Unique username, bcrypt password hash, active flag and timestamps. The local CLI allows up to two active accounts. |
| auth_sessions | User reference, SHA-256 hash of the current refresh token, creation and absolute expiry timestamps, and optional revocation timestamp. |
| auth_login_limits | Hashed client IP key, attempt count and window reset timestamp. |
| companies | Permanent ID, display name, generated unique normalized name, active flag and timestamps. |
| products | Permanent ID, company reference, display name and packing, generated normalized identity, MRP, reported closing stock, sellable stock, optional image path, active flag, last-seen import reference and timestamps. Both stock columns are nonnegative. |
| customers | Required Party Name (stored as name), optional Address, active flag and timestamps. Legacy detail columns are retained for compatibility. Customer UUIDs survive updates, deactivation and restoration. |
| customer_state | Singleton UUID, independent nonnegative bigint revision and last customer update timestamp. |
| orders | Unique server-generated order number, customer and creator references, customer snapshot, status, exact totals, notes, revision, last stock import generation, cancellation metadata, billed actor and timestamp, optional external bill number and notes, and external billing reconciliation flag. |
| order_items | Order and product references, positive quantity, snapshots of product name, packing, company name and MRP, generated line total, activity and current-generation deduction metadata. Removed lines remain archived for history and movements. |
| order_mutations | Unique request UUID, order and actor references, order revision, normalized payload hash, persisted result and audit data. |
| order_status_history | UUID, order reference, previous and new statuses, changing user, timestamp, optional reason, archived billing reference and unique order/revision pair. |
| stock_imports | Actor, filename, SHA-256, status, base and applied revisions, counts, unique idempotency key and timestamps. Applied records require manual reconciliation metadata. Changed imports have a unique applied revision greater than the base. No-op imports may share the base revision. |
| stock_movements | Product and actor references, exactly one of an order item or an import reference, nonzero stock change, movement type, unique operation key and timestamp. Order movements must identify the product on their order item. |
| inventory_state | One UUID-keyed row initialized to revision zero. Its nonnegative bigint revision can be incremented with inventory mutations. |

Business record primary keys are UUIDs. MRP uses numeric(12,2), line totals numeric(24,2), and order totals numeric(30,2). Drizzle represents them as decimal strings. Order calculations use integer cents. Timestamps are timezone-aware. Foreign keys restrict deletion of referenced records.

## Inventory and order history

ProductLedger.XLS is the sole external inventory source. PostgreSQL generates normalized identity keys by collapsing whitespace, trimming and lowercasing according to the database locale. Company identity is normalized name. Product identity is company ID plus normalized product name and packing. Both unique constraints include inactive records so a returning entry can reuse its ID. MRP, quantities and image paths are outside identity. Confirm how to map renamed entries before building the importer.

Confirmation locks the singleton inventory row first with SELECT FOR UPDATE. It checks the request ID before the expected revision so a successful retry can replay after later imports. Company and product updates, history, stock movements, and any revision increment commit together. Future stock-changing order operations must take the same inventory lock before reading or changing stock. Revisions are bigint values serialized as decimal strings at the API boundary.

Missing records are flagged inactive. Their quantities are retained, and active catalog consumers must filter for active products and companies. Returning products reuse their IDs and image paths, with stock set to the newly exported closing value. No-op imports update last-seen bookkeeping and history without publishing a new inventory revision.

Phase 5 migration `0002_stock_import_confirmation.sql` replaces the revision check and adds a partial unique index for advancing revisions. It changes constraints only and must be applied through the separate migration command before enabling confirmation.

Phase 6 uses the existing schema and indexes. Company counts join active products in one grouped query using the product company/activity index. Product lookup and filters reuse UUID, company/activity and normalized identity indexes where applicable. Name and packing substring search scan the filtered rows. The IndexedDB workflow keeps routine searches off the server. Snapshot reads use one repeatable-read transaction and return the revision and catalog together. Image changes take the same inventory row lock as confirmation and update the image path and revision atomically.

Phase 7 migration `0003_customer_management.sql` adds five nullable customer columns and four non-unique indexes for alphabetical listing, active filtering, and exact mobile and GSTIN matching. Existing customer rows, UUIDs and order references are preserved. Party name substring search scans the filtered rows. Duplicate detection reports matching names without enforcing uniqueness. Customers can be created before any inventory import. Customer writes never increment the inventory revision.

Phase 8 migration `0004_order_stock_transactions.sql` adds order and line fields, order mutation history and a separate stock import generation. It assigns unique numbers to existing orders, backfills totals from their saved lines and initializes the generation from confirmed import records. Existing customer snapshots and deduction provenance remain unknown when they were never recorded. The migration was tested locally and must be applied separately before enabling Phase 8.

Phase 9 migration `0005_billing_status.sql` adds nullable billing metadata and the status history table without modifying existing orders. It adds indexes for billed date, case-insensitive exact external bill number, and flagged reconciliation listings. The history uniqueness index supports reading transitions newest first. The migration was reviewed and tested in disposable PostgreSQL and is pending on Neon.

Phase 11 migration `0006_customer_sync_revision.sql` creates and seeds customer_state at revision zero, using the most recent existing customer update timestamp when available. It leaves customer records intact. Customer create, changed edits and lifecycle changes lock this row and update it in the same transaction as the customer. Unchanged edits and lifecycle retries retain their timestamps and revisions. The configured Neon database has this migration and its singleton row.

Orders, imports and image changes acquire the inventory singleton lock first. Each successful import advances its generation, including a no-op import with a fresh request ID. An idempotent replay never advances it. Current-generation order deductions are stored per line. Older deductions need explicit review before restoration. Stock moves, order revisions and idempotency results commit together.

## Commands

Run from backend/ on Node.js 22.

| Command | Purpose |
|---|---|
| npm run db:generate -- --name descriptive_name | Generate migration SQL and metadata from the schema, without a database connection. |
| npm run db:check | Perform a read-only connectivity check using DATABASE_URL. |
| npm run db:migrate | Apply pending SQL through the direct DATABASE_MIGRATION_URL after checking the separately configured DATABASE_MIGRATION_HOST and DATABASE_MIGRATION_NAME against the connection target. |
| npm test | Run the existing API tests and apply the migrations to disposable PGlite PostgreSQL for schema verification. |

Review the SQL and verify the intended branch, endpoint and database in Neon before setting the migration variables. Keep these variables local to the operator. The migration command checks the database name returned by PostgreSQL and takes a session advisory lock before applying SQL. The application and Vercel Functions never invoke these commands. Use the pooled DATABASE_URL for application traffic.

## Open decisions

External invoice generation, discounts and tax remain open. The application records billing status and uses saved MRP snapshots for structured order documents.

## Phase 25 order status constraint

Migration `0007_order_status_integrity.sql` restricts `orders.status` to `PENDING_BILLING`, `BILLED`, and `CANCELLED`. Verify stored statuses before migration. PGlite runs validate the constraint, and the migration sequence also passed on temporary Neon.

## Sequential order numbers

Migration `0008_sequential_order_numbers.sql` changes the existing unique `orders.order_number` default from a UUID-derived string to `ORD-` followed by the next value of `public.order_number_seq`. The bigint sequence starts at 1, increments by 1, caches one value and never cycles. Formatting pads to six digits and keeps all digits above 999999. Order UUIDs and all references stay intact.

The migration locks `orders` while changing the default and seeding the sequence. It leaves issued numbers intact, skips 32-character legacy UUID suffixes, and advances past the greatest supported existing sequential number only when necessary. The existing unique constraint still applies. Reapplying the migration cannot rewind the sequence past allocated values. Sequence allocations survive transaction rollback, so gaps are expected and are never filled.

## Product image metadata

Migration `0009_product_image_metadata.sql` adds nullable `image_url`, `image_file_id` and `image_updated_at` plus bigint `image_version` with default 0. It keeps `image_path`, existing UUIDs and their references. A managed image requires a unique provider ID, HTTPS URL, positive version and update timestamp. It occupies the image association in place of a legacy path. The legacy path mutation increments the image version only when the path changes, including removal. Excel import updates stock, MRP and activity without changing image fields. Returning products retain their association.

Migration `0010_product_image_mutations.sql` adds the persistent image mutation journal. It stores the caller, product, payload hash, intended immutable path, committed result or failure, cleanup reference and lease. The product assignment, inventory revision and journal result commit together under the inventory lock. Only provider references and metadata are persisted.

## Phase 25D customer cleanup and test-data reset

Migration 0011 removes the legacy customer contact person, mobile, city and GSTIN columns and their two indexes. The remaining columns are id, name, active, created_at, updated_at and address. The existing UUID keys, name check and three surviving indexes stay in place. Name is required. Address is optional. Historical order snapshots retain the recorded name and address. The migration removes only redundant customer keys from the order JSON and advances the customer revision.

Migration 0012 adds inventory_state.reset_revision. The reset advances both revisions and publishes the new inventory revision as the reset marker. The order sequence uses a transactional restart after deletion of testing orders.
