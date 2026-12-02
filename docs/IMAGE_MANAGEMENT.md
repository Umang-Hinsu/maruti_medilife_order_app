# Product image management

## Product details and selection

The Products list uses square, contained thumbnails with native lazy loading and asynchronous decoding. Missing references and loading failures show a placeholder. Legacy paths resolve beneath `VITE_PRODUCT_IMAGE_BASE_URL` and use the original file for both sizes. Managed images use a shared thumbnail while the viewer loads the larger variant. The viewer supports Back, Escape and Close. Touch users can pinch, double-tap and pan. Desktop users can use zoom buttons, double-click and drag.

The product details screen reads the active product and company from IndexedDB. Select or drop one JPG, JPEG, PNG or WebP up to 5 MB (5,000,000 bytes). The browser inspects the file signature and dimensions, rejects animated inputs and limits source images to 24 million pixels before decoding. It encodes an orientation-correct WebP from canvas pixels, removing source EXIF and GPS metadata. It preserves aspect ratio, avoids upscaling and tries bounded quality and dimension steps. The temporary compressed preview reports both sizes and the output dimensions. Clearing the selection leaves the saved image alone. Replace and Remove require confirmation.

## Phase 25B integration

### Backend foundation

Phase 25B.1 uses the official `@imagekit/nodejs` 7.15.0 SDK with Sharp 0.35.6 for bounded WebP decoding. These dependencies are backend-only. The service builds its SDK client on first use and uses in-memory multipart uploads. Set `IMAGEKIT_PRIVATE_KEY` and `IMAGEKIT_URL_ENDPOINT` on the backend. `IMAGEKIT_PUBLIC_KEY` is optional and unused by server authentication. `IMAGEKIT_TIMEOUT_MS` defaults to 8000 and accepts 1000–15000. Missing or invalid configuration disables storage operations without affecting catalog reads or the legacy path endpoint. SDK logging and automatic provider retries are disabled. [Official Node.js SDK](https://github.com/imagekit-developer/imagekit-nodejs)

Production images use `/maruti-medilife/products/{productUuid}/{imageUuid}.webp`. Isolated provider tests use `/maruti-medilife-test/products/` and require separate authorization before any live writes. The backend supplies both identifiers, prohibits overwrites, validates provider metadata and normalizes the URL against the configured CDN endpoint. Public product images can be accessed by anyone with the URL. Obtain owner approval for public delivery and keep customer records, order documents and other private data outside this workflow.

The picker accepts JPG, JPEG, PNG and WebP up to 5 MB, then compresses to WebP before transmission with a target of 150–200 KB. The backend validator accepts still WebP of at most 300,000 bytes, 1200 × 1200 pixels and 1,440,000 decoded pixels. It verifies the file container, decoded dimensions and successful pixel decoding. MIME claims and filenames alone are insufficient. The validator rejects animation, malformed files and unsupported formats. Phase 25B.2 uses bounded in-memory multipart parsing with authentication, request validation, CORS, applicable CSRF checks, rate limits and persistent idempotency.

### Assignment and cleanup for Phase 25B.2

Store a durable upload intent with the immutable path, mutation ID and expected image version before calling ImageKit. Upload the bytes outside the inventory transaction. Lock the inventory revision row first, verify the product and expected image version, assign the new image, increment image and inventory revisions and commit. Record any previous managed asset as a cleanup job in the same transaction. When assignment loses a race or fails, mark the newly uploaded file eligible for cleanup. A failed old-file deletion leaves the committed image assigned.

For removal, verify the expected version and clear the image fields while retaining an incremented version. Commit the change and its inventory revision before processing the old managed file. The cleanup job must verify that the file is unreferenced and that no active assignment intent can give it a reference. Match the provider file ID and managed path before deleting. Treat a provider 404 as completion. Legacy paths and external files have no managed deletion path.

A timeout or process crash can leave an upload committed in ImageKit before the backend receives or stores its ID. Recover from the durable intent by resolving the exact immutable path in ImageKit and recording the verified file ID. Keep provider cleanup jobs durable, claim them with a database lease, and retry them using bounded scheduled or request-driven execution. Recheck references before deleting and retain failed jobs for later recovery. ImageKit asset deletion may leave cached CDN variants until expiry or an explicit purge. The journal keeps successful results for replay. An uncertain upload can be retried with the same request ID and bytes. Recovery checks the exact path and never repeats the upload. Another request for the same product from the same user is blocked while the original upload is unresolved. After 15 minutes, an unleased intent can be expired and handed off to cleanup. Cleanup can continue probing for a late asset. Run bounded cleanup with the guarded administrative command in [Deployment](DEPLOYMENT.md). Browser image cache invalidation runs after committed catalog metadata changes.

### Delivery and caching

The shared thumbnail and viewer resolve deterministic `tr=w-120,h-120,c-at_max,f-webp&v={imageVersion}` thumbnail and `tr=w-1200,h-1200,c-at_max,f-webp&v={imageVersion}` full-size URLs. Images retain their aspect ratio and use direct CDN delivery. Share the thumbnail URL across Products, Product Details, New Order, Edit Order and Order Details. Load the full-size variant when the viewer opens. [ImageKit resizing and cropping](https://imagekit.io/docs/image-resize-and-crop)

The existing Workbox worker imports a Cache First handler for the explicit HTTPS `VITE_IMAGEKIT_URL_ENDPOINT` account base. The full origin, account path, managed UUID path, transformations and image version must match. The handler fetches anonymously with credentials omitted and rejects redirects, opaque responses, non-200 status, partial content, HTML, and private or noncacheable responses. It verifies the WebP body and decodes the dimensions before writing the entry. If CORS fails, the viewer or thumbnail can attempt direct display without caching. The live CDN endpoint and CORS policy still need an authorized check.

The independent stable caches are `maruti-product-thumbnails-v1` (1,000 entries by default) and `maruti-product-full-images-v1` (500 entries). Their default maximum age is 180 days from download. Limits and age are build-time configuration. Valid hits skip the CDN, and offline cache misses show a thumbnail or placeholder where available. Browser eviction, unsupported decoding and storage quota can prevent retention. Cache errors do not block the business application.

## Data synchronization

The protected Product images section matches current active managed product thumbnails against actual Cache Storage entries. It reports response-body bytes for unexpired stored images, separately from the browser estimate of overall site storage. Product records without a managed image are excluded. The browser can optionally be asked to grant persistent storage once. The request is optional and storage can still be evicted.

Download missing thumbnails uses one deterministic URL per image and up to four concurrent downloads by default. The worker shares in-flight requests with normal rendering. Cancellation stops the queue and aborts requests that have no other viewer. Rate limiting stops scheduling more downloads. The app continues after individual failures and can retry the remaining entries. Manual preparation does not download full-size images or start at launch or after imports.

Clear image cache removes only the two image caches and cancels pending image writes. Logout clears both caches until the owner approves retention of public product photos. Compatible service worker updates preserve the caches. Replacements and removals clear obsolete variants after the authoritative catalog commits, including changes learned during revision synchronization. Soft deactivation keeps previously downloaded variants. Stock, price and inventory revision changes alone preserve cached images.

## Isolated performance measurements

The production-build worker was exercised in Edge against a local HTTPS fixture. Server-side GET counts separated actual image requests from worker responses and browser caching. The two sample variants were 98 bytes for the thumbnail and 1,618 bytes for the full image.

| Scenario | Fixture image requests |
| --- | --- |
| Initial Products thumbnail | 1 |
| Reload, browser restart and local product search | 0 additional |
| Viewing the same thumbnail in New Order | 0 additional |
| First full-size viewer open | 1 additional |
| Repeated full-size viewer open | 0 additional |
| Compatible worker update with retained entries | 0 additional |
| Inventory synchronization with unchanged image references | 0 additional |
| Image removal invalidation | 0 additional |
| Manual preparation with 1 of 9 thumbnails already saved | 8 additional, peak concurrency 4 |
| Retry after three deliberately invalid or missing responses | 3 additional |

The successful preparation left 588 response-body bytes in the thumbnail cache. These single-color fixtures verify cache behavior and do not estimate real product-photo sizes or production CDN latency.

Phase 25C repeated this verification on the production build. Hosted ImageKit testing remains subject to the isolated-provider authorization and configuration recorded in [Production readiness](PRODUCTION_READINESS.md).

## Phase 25D image recovery

After a failed or uncertain upload, the image screen releases navigation and allows unrelated work. The original operation remains retryable for that product during in-app navigation. A known provider rejection returns a specific error without starting another upload automatically. Review Vercel logs, the migration journal and the ImageKit environment before diagnosing a hosted failure.
