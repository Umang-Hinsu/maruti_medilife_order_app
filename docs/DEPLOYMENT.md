# Maruti Medilife deployment

Maruti Medilife uses two Vercel projects from the same repository. Set the frontend project root to `frontend` with Vite and the `dist` build output. Set the backend project root to `backend` with Express on the Node.js runtime. Run database migrations separately when authorized.

## Production configuration

- Frontend `VITE_API_BASE_URL` points to the HTTPS backend URL ending in `/api/v1`. A relative `/api/v1` works where a same-origin proxy is configured, including the local preview fixture. Optionally set `VITE_PRODUCT_IMAGE_BASE_URL` for the approved static image origin.
- Backend `DATABASE_URL` uses a valid PostgreSQL Neon connection URL, `JWT_SECRET` uses at least 32 characters, and `FRONTEND_ORIGIN` is the exact HTTPS frontend origin with no path or trailing slash. Set these on the backend Vercel project for the deployment environment. A production configuration change takes effect on a subsequent deployment.
- Verify refresh-cookie behavior in the target browsers. Separate unrelated origins can encounter third-party cookie restrictions. Frontend and API subdomains on the same custom site preserve separate project roots and are suitable for testing the existing cookie flow.

The frontend Vercel config rewrites supported page routes to `index.html` and makes the worker, helper and manifest revalidate. Icons, compiled assets, and API paths are outside those rewrites. Workbox uses its own matching navigation allowlist and has no API runtime caching. [Vercel Vite deployment](https://vercel.com/docs/frameworks/frontend/vite) · [Vercel rewrites](https://vercel.com/docs/routing/rewrites)

## Local production verification

From the repository root in PowerShell, build the production frontend with the local relative API URL and run the browser checks with the isolated backend. The fixture uses Vite preview and can publish a second worker revision for the update test.

```powershell
$env:VITE_API_BASE_URL = '/api/v1'
npm.cmd --prefix frontend run build
$env:MARUTI_PWA_PREVIEW = '1'
$env:MARUTI_BROWSER_CHANNEL = 'msedge'
npm.cmd --prefix frontend test -- pwa.spec.ts
Remove-Item Env:MARUTI_PWA_PREVIEW
```

For manual testing, `npm run preview -- --port 5173` from `frontend` starts Vite preview with the existing local API proxy. Use an available port and configure the local backend origin to match it. Inspect the manifest, service worker, Cache Storage, IndexedDB and Network in the browser’s Application tools. Verify direct and refreshed page routes, manifest and icon MIME types, the worker update flow, and protected API traffic. Preview validates the build locally. Hosted rewrites and device installation remain release checks.

After deployment is approved, verify these checks on the real HTTPS frontend origin with an authorized test account and isolated business data. Confirm that the API responds at its own origin, static assets return their expected MIME types, and unknown frontend assets and API paths avoid the SPA fallback.

## Release readiness

The release is pending the checks in [Production readiness](PRODUCTION_READINESS.md), including the hosted preview, commercial plan eligibility and final-domain cookie behavior. Review migration 0007 before applying it to the business database.
