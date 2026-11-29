# Frontend authentication

## Local development

Run the frontend and backend as described in [FRONTEND.md](FRONTEND.md). Open `http://localhost:5173` and use the exact same value for the backend's local `FRONTEND_ORIGIN`. The Vite proxy preserves the Origin header and forwards `/api/v1` to port 3000. Provision application users using the documented backend CLI against the intended development database.

## Implementation

The login page uses the existing React app with React Hook Form and Zod. It matches the backend's trimmed username of at most 100 characters and password of up to 72 UTF-8 bytes, preserving password whitespace. The responsive fallback uses the application name and neutral tokens because approved Figma references and logo exports are unavailable. The protected layout provides sign-out in the shared Account menu on mobile and desktop.

Login uses `POST /auth/login` through the centralized credentialed client. The response supplies the access token and user. On reload, `POST /auth/refresh` rotates the HTTP-only cookie, then bearer `GET /auth/me` verifies the user. Session initialization gates protected pages before rendering. A confirmed invalid session redirects to login. Transient initialization failure shows a retry action. Login accepts only recognized same-origin protected return paths.

Only safe user fields and temporary status live in Zustand. Access tokens stay in module memory. Browser cookies handle refresh credentials. The client coalesces refreshes within a tab and uses Web Locks for cookie mutations across tabs where supported. Eligible bearer reads are replayed once after refresh. A rejected write can refresh credentials for the next attempt while the original write failure is returned to the caller. An explicit retry of an uncertain order write reuses the same mutation request ID and payload.

Sign-out calls `POST /auth/logout`, immediately hides protected routes, invalidates previous authenticated API responses, clears the query cache and clears the Dexie inventory and customer tables in a transaction. There is currently no temporary order form state. Future in-memory order drafts must be cleared by the same lifecycle. A non-secret logout marker triggers sign-out in other tabs and suppresses automatic restoration until explicit login. An explicit sign-in invalidates the previous in-memory session in other tabs. Verified accounts claim the IndexedDB cache by owner and epoch. A network failure reports that server revocation could not be confirmed. The marker normally persists across reload through localStorage. If the browser blocks storage, suppression is limited to the current tab session.

## Separate Vercel projects

Set the frontend `VITE_API_BASE_URL` to the backend's HTTPS API base ending in `/api/v1`. Set the backend `FRONTEND_ORIGIN` to the exact frontend HTTPS origin without a trailing slash. Cookie requests send credentials and `X-CSRF-Protection: 1`. The production backend uses a Secure, HttpOnly, Partitioned `__Host-maruti-refresh` cookie with `SameSite=None` and `Path=/`. Local HTTP uses the backend's development cookie. Verify credentialed CORS, cookie rotation and logout on the eventual deployed origins and target browsers. Service worker API caching stays disabled.

## Browser tests

Install dependencies in both projects. Run `npx playwright install chromium` in `frontend/` or set `MARUTI_BROWSER_CHANNEL=msedge` to use installed Edge. Run `npm run test --prefix frontend` from the repository root. The suite builds the backend and starts an isolated Express fixture on 5300 and Vite on 5301. The fixture migrates an in-memory PGlite database and creates disposable active and inactive users. The real auth routes exercise login, restoration and logout. Request interception simulates expired tokens, transport failures and invalid sessions. The test fixture never connects to Neon.
