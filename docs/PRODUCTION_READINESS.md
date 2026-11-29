# Production readiness

**Recommendation: NOT READY**

Reviewed 29 November 2026 against the Phase 25 working tree based on `cf16358`.

| Area | Status | Evidence and remaining requirements |
| --- | --- | --- |
| Frontend and backend | PASS locally | Build, Express startup, and browser integration are covered locally. Hosted smoke tests remain pending. |
| Database | PASS for isolated smoke | Verified all migrations, production pooled connections, and a two-user last-unit race on temporary Neon. Business database backup and restore rehearsal, production target review and status preflight remain pending. |
| Security | PASS for production dependency scan | Both npm production advisory scans reported zero known vulnerabilities. Track the moderate development-tooling advisories and verify final HTTPS cookie behavior in preview. |
| Excel import | PASS locally | The approved workbook parsed in memory. Synthetic imports exercised atomic replacement and conflict handling. Verify real multipart behavior on the hosted preview. |
| PWA and custom icon | PASS locally | Production preview verifies manifest, assets, caching and safe updates. A temporary Edge profile verified installation, standalone launch and sign-in in Phase 25. Physical mobile checks remain outstanding. |
| Authentication and configuration | BLOCKED | Set final HTTPS origins. Prefer frontend and API subdomains on the same site. Verify cookie rotation and restoration under browser privacy settings before release. |
| Commercial hosting | BLOCKED | Select Vercel Pro or Enterprise, confirm account and region, and review Neon usage limits and restore retention. |

## Platform limits

Vercel requires Pro or Enterprise for commercial deployments. The default function request ceiling and non-streamed response ceiling are both 4.5 MB. The app defaults to a 3,500,000-byte workbook limit. Pro Fluid Compute has a documented 300-second default and 800-second general maximum, with longer durations available through beta opt-in. [Vercel commercial-use guidelines](https://vercel.com/docs/limits/fair-use-guidelines) · [Function limits](https://vercel.com/docs/functions/limitations) · [Function duration](https://vercel.com/docs/functions/configuring-functions/duration)

Neon Free lists 1 GB PostgreSQL storage per project, 20 GB combined, 100 CU-hours per project per month, and 5 GB monthly public network transfer per project. Compute is suspended if the monthly compute or transfer allowance is exhausted. Launch and Scale list 500 GB monthly included public egress. Confirm retention and limits in the selected account. [Neon pricing](https://neon.com/pricing)

## Configuration and release

| Project | Environment |
| --- | --- |
| Backend | `DATABASE_URL`, `JWT_SECRET`, and exact HTTPS `FRONTEND_ORIGIN` without a trailing slash. Optional `STOCK_IMPORT_MAX_BYTES`. |
| Frontend | `VITE_API_BASE_URL` with the HTTPS API origin ending in `/api/v1`. Optional `VITE_PRODUCT_IMAGE_BASE_URL`. |
| Separate migration runner | `DATABASE_MIGRATION_URL`, `DATABASE_MIGRATION_HOST`, and `DATABASE_MIGRATION_NAME` for the reviewed direct Neon target. |

1. Confirm the commercial plan and HTTPS domain arrangement. Configure separate Vercel projects and separate test credentials.
2. Run the full workflow against the release preview on isolated Neon. Verify actual hosted timing, upload limits and cookie behavior.
3. Back up the business database and test restoring to a separate branch. Identify orders with unexpected statuses before applying migration 0007. Resolve any such records with business approval.
4. After explicit deployment authorization, apply reviewed migrations separately, deploy the backend and verify the API, then deploy the frontend and verify deep links, authentication and PWA updates.
5. Keep the prior compatible app deployments available for rollback. Verify schema compatibility before reverting app versions. Account for writes since the restore point before any database restoration.

[Integration test report](INTEGRATION_TEST_REPORT.md) · [Deployment guide](DEPLOYMENT.md)
