# Maruti Medilife PWA

Phase 24 registers one Workbox service worker in secure production builds. The Web App Manifest uses Maruti Medilife for both names, describes the stock and order application, and sets its ID, start URL, and scope to `/`. It opens in standalone mode, uses `en-IN`, follows the approved navy and pale blue palette, and allows normal orientation.

## Installation

Open **Account → Install App**. Browsers that support a deferred install prompt open it only on request. After dismissal the app offers manual instructions for that visit. Installed and standalone sessions hide the action when the browser exposes that state.

- **Android Chrome** uses **Install app** or **Add to Home screen** in the browser menu.
- **iPhone and iPad Safari** use **Share → Add to Home Screen**. Enable **Open as Web App** when available. [Apple’s installation instructions](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)
- **Desktop Chrome and Edge** offer an address-bar install button or an option in the browser’s app menu. Browser policy and private browsing can affect availability.

The mobile viewport uses existing safe-area padding. Printing and saving as PDF depend on the available OS print dialog. If standalone printing is unavailable, open the protected document in a regular browser and sign in there.

## Icon replacement

The original lives at `frontend/public/icons/app-icon.png`. The current supplied file contains JPEG data despite the extension. The generator reads the actual format and preserves the source bytes. From `frontend/`, run `python -m pip install Pillow` in the development Python environment, then run `npm run generate:icons`. The script accepts PNG or JPEG source artwork at least 192 pixels on each side.

| Files | Sizes |
| --- | --- |
| `icon-192.png`, `icon-512.png` | 192×192, 512×512 |
| `maskable-192.png`, `maskable-512.png` | 192×192, 512×512 with the artwork inside the central safe circle |
| `apple-touch-icon.png` | 180×180 |
| `favicon.ico` | 16×16, 32×32, 48×48 |

To replace the icon, save the approved artwork at the source path and regenerate the derivatives. Verify their dimensions and appearance, run the production build, and preview before an approved frontend deployment. Browsers and operating systems can retain an old icon until the installed app updates or is reinstalled. Keep the manifest ID stable.

## Offline and logout

Workbox precaches the application shell, compiled revisioned assets, and generated icons. Its navigation fallback covers the app’s routes, including the protected document route. APIs, order document payloads, Excel files, and mutations stay on the network. The document route still requests current data from the live API. Background mutation sync is disabled.

The shell fallback also covers `/sync`, with the same protected session checks as other routes. Refresh data works on the account-scoped IndexedDB catalog and leaves Cache Storage alone. Data synchronization appears in mobile More and the desktop sidebar. Install App remains in Account.

The existing Dexie database retains account-scoped inventory and customers. A verified in-memory session can browse synchronized catalogs while offline with stale-data notices. Cold starts still verify the session against the backend. Login, catalog edits, order and billing operations, Excel import, live history, and printable documents require the backend. Reconnection checks dataset revisions and only refreshes missing or changed snapshots.

Logout clears private query and IndexedDB data via the existing cross-tab session flow. Protected routes unmount their forms and files. Public shell assets remain available, and the worker remains registered.

## Application updates

A waiting worker surfaces **Update Now** and **Later**. **Account → App update** reopens a deferred notice. Update activation is disabled while forms are dirty, stock imports are staged, critical requests are running, or an order, billing, or import outcome is uncertain. Resolve uncertain operations with the original request in the existing flow before updating.

Explicit activation requires a single app window in the same browser profile. Close other tabs and installed windows after finishing their work. The waiting worker checks open same-origin clients before activation. Browsers can open a new window after that check, and separate browser profiles maintain independent registrations. The app reloads only the initiating window after it observes the selected worker take control. The browser can also activate a waiting worker once all previous clients close. Workbox cleans obsolete precache entries and leaves IndexedDB and unrelated caches in place.

Use the production preview checks in [DEPLOYMENT.md](DEPLOYMENT.md) for browser diagnostics. A temporary Microsoft Edge profile passed the installability check, selected the manifest icon, installed the app, launched it in standalone mode, and signed in against the isolated backend. Verify the installed icon on the OS launcher, physical Android and iOS installation, mobile file selection, and printing on the intended devices before release.

## Phase 25 verification

Production-preview testing covers the public precache, live order document access, waiting-worker update guards and catalog preservation. See [Integration test report](INTEGRATION_TEST_REPORT.md).

## Product images

The generated worker imports the dedicated image Cache First handler and retains the existing precache, navigation and activation behavior. Only approved ImageKit variants can be stored. Image caches survive compatible worker updates and remain separate from the public shell and IndexedDB metadata. An active thumbnail download guards activation and stops on cancellation, logout or connectivity loss. Logout clears image caches pending owner approval for retention. See [Image management](IMAGE_MANAGEMENT.md).

Phase 25C repeated the built-worker and compatible update tests. The [deployment guide](DEPLOYMENT.md) includes post-release checks for an already installed app on Android, PC, iOS and iPadOS.
