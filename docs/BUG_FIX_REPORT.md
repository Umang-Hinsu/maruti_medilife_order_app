# Phase 25D bug fix report

## Findings

| Issue | Confirmed finding |
| --- | --- |
| Customer schema | Previous changes narrowed customer inputs and UI. The physical legacy columns and indexes remained in Drizzle, and order creation still selected and copied those fields. Migration 0011 removes the obsolete fields while preserving keys, constraints and recorded names and addresses. |
| Old order numbers | The reviewed code already uses the PostgreSQL order_number_seq default introduced in 0008. Historical numbers stay as issued. Disposable PostgreSQL generated ORD-000001 before and after a reset. Hosted order rows, sequence default and migration history are required to distinguish historical display values from an outdated deployment. |
| Image upload failure | Local ImageKit credentials are absent. A blank unused public key could also disable configuration. Verified request and provider-mock tests exercise multipart upload, rejection and uncertain recovery. Production logs and operation rows are required to establish the cause of the reported production failure. |
| Navigation lock | The app used an uncertain operation to block navigation and updates indefinitely. Navigation now resumes when the request settles. The user can revisit the product and retry its original operation while the page session remains open. |
| Reset | The ordered reset uses a transaction, verifies the sequence and final counts and advances both sync revisions. It retains login users and sessions and exports assigned provider references to a private manifest. Outstanding image work blocks the reset until safely reconciled. |

The verified customer columns are id, name, active, created_at, updated_at and address. The retained indexes are customers_pkey, customers_active_name_id_idx and customers_name_id_idx. The customer name constraint and order foreign key were verified on an upgraded disposable database.

## Local verification

The backend passed 103 tests, including the populated migration and reset test. The standard browser suite passed 75 cases. The isolated production-preview suite covered PWA and image caching. A final targeted run passed 23 browser tests, including recovery after navigation, retry with the same mutation ID and reset detection at an already cached inventory revision. Both type checks and production builds passed. The frontend passed lint. The backend project defines no lint command.

## Production status

No hosted operation has been performed. The direct Neon target settings, existing Vercel project access, hosted logs and an isolated ImageKit configuration were unavailable. The owner authorized the business-data reset. Execution still depends on the requested release approval, verified target and recovery point. Production deletion counts, login-user counts, provider cleanup and the final empty dashboards await that execution. Cloud asset deletion requires its separate authorization.

See the [release and reset runbook](DEPLOYMENT.md) for the maintenance sequence.
