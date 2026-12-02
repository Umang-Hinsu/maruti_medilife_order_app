import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';
import { expect, test } from './browser-test';

const snapshot = '**/api/v1/inventory/snapshot';
const version = '**/api/v1/sync/version';
const first = { id: randomUUID(), name: 'Valley Pharma' };
const second = { id: randomUUID(), name: 'North Labs' };
const product = (name: string, companyId: string, stockQuantity = 1) => ({
  id: randomUUID(), companyId, name, stockQuantity, mrp: '12345.60', packing: '10 tablets', imagePath: null,
});
const alpha = product('Alpha tablets', first.id);
const beta = product('Beta dosage', second.id, 0);
const data = (revision: string, companies: object[], products: object[]) => ({
  data: { inventoryRevision: revision, snapshotAt: new Date().toISOString(), companies, products },
});
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64');
async function mockViewerImage(page: Page) {
  await page.route('**/product-images/images/zero.png', (route) => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="700"><rect width="1200" height="700" fill="white"/></svg>',
  }));
}
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search products or companies' });
const company = (page: Page) => page.getByRole('combobox', { name: 'Company' });

async function refreshFromSync(page: Page) {
  await page.getByRole('navigation', { name: 'Desktop navigation' }).getByRole('link', { name: 'Data synchronization' }).click();
  await page.getByRole('button', { name: 'Refresh data' }).click();
  await expect(page.getByRole('heading', { name: 'All data up to date' })).toBeVisible();
  await page.goBack();
}

async function signIn(page: Page) {
  await page.goto('/products');
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/products$/);
}

test('renders the live cached stock, exact MRP, packing and image fallbacks across viewports', async ({ page }, info) => {
  await page.route('**/product-images/images/zero.png', (route) => route.fulfill({
    contentType: 'image/png',
    body: png,
  }));
  await page.setViewportSize({ width: 390, height: 850 });
  await signIn(page);
  await expect(page.getByRole('list', { name: 'Products' })).toBeVisible();
  await expect(page.getByText('Zero Stock', { exact: true })).toBeVisible();
  await expect(page.getByText('Stock 0 · ₹12.30')).toBeVisible();
  await expect(page.getByText('Out of stock')).toBeVisible();
  await expect(page.getByText('Inactive Stock')).toHaveCount(0);
  await expect(company(page).getByRole('option', { name: 'Fixture Pharma' })).toHaveCount(1);
  await expect.poll(() => page.locator('.product-image img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1);
  await expect(page.locator('[data-image-fallback]')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('inventory-mobile.png') });
  for (const width of [320, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(page.getByRole(width >= 1024 ? 'table' : 'list', { name: 'Products' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (width === 1440) await page.screenshot({ path: info.outputPath('inventory-desktop.png') });
  }
  await expect(page.getByRole('row', { name: /Zero Stock/ })).toContainText('10');
});

test('combines local substring and company filters, reacts to snapshots and resets a removed company', async ({ page }) => {
  let revision = '0';
  let companies = [first, second];
  let products = [alpha, beta];
  await page.route(version, (route) => route.fulfill({ json: { data: { inventoryRevision: revision, customerRevision: '0' } } }));
  await page.route(snapshot, (route) => route.fulfill({ json: data(revision, companies, products) }));
  await signIn(page);
  await expect(page.getByText(alpha.name)).toBeVisible();
  await expect(page.getByText('₹12,345.60').first()).toBeVisible();
  await expect(page.getByText('10 tablets').first()).toBeVisible();
  const apiCalls: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/v1/')) apiCalls.push(request.url()); });
  await company(page).selectOption(second.id);
  await expect(page.getByText(alpha.name)).toHaveCount(0);
  await search(page).fill('ETA DO');
  await expect(page.getByText(beta.name)).toBeVisible();
  await search(page).fill('nothing');
  await expect(page.getByText('No matching products.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByText(alpha.name)).toBeVisible();
  await search(page).fill('valley');
  await expect(page.getByText(alpha.name)).toBeVisible();
  await expect(page.getByText(beta.name)).toHaveCount(0);
  expect(apiCalls).toHaveLength(0);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await company(page).selectOption(second.id);
  await expect(page.getByText(beta.name)).toBeVisible();
  revision = '1';
  companies = [first];
  products = [{ ...alpha, stockQuantity: 7, mrp: '62.50' }, product('New item', first.id)];
  await refreshFromSync(page);
  await expect(company(page)).toHaveValue('');
  await expect(company(page).getByRole('option', { name: second.name })).toHaveCount(0);
  await expect(page.getByText('New item')).toBeVisible();
  await expect(page.getByText(beta.name)).toHaveCount(0);
  const row = page.getByRole('row', { name: /Alpha tablets/ });
  await expect(row).toContainText('₹62.50');
  await expect(row.getByRole('cell', { name: '7', exact: true })).toBeVisible();
  expect(apiCalls.map((url) => new URL(url).pathname)).toEqual(['/api/v1/sync/version', '/api/v1/inventory/snapshot']);
});

test('reads product details locally and previews only eligible files without writing images', async ({ page }, info) => {
  await page.route('**/product-images/**', (route) => route.fulfill({ status: 404 }));
  await signIn(page);
  await search(page).fill('zero');
  const row = page.getByRole('row', { name: /Zero Stock/ });
  await expect(row.locator('[data-image-fallback]')).toBeVisible();
  const apiCalls: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/v1/')) apiCalls.push(request.url()); });
  const details = row.getByRole('link', { name: 'View details for Zero Stock' });
  await details.click();
  await expect(page).toHaveURL(/products\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: 'Zero Stock' })).toBeVisible();
  const summary = page.getByRole('region', { name: 'Product information' });
  for (const label of ['Fixture Pharma', '10', '₹12.30', '0', 'Out of stock']) {
    await expect(summary.getByText(label, { exact: true })).toBeVisible();
  }
  const input = page.locator('input[type=file]');
  const replace = page.getByRole('button', { name: 'Replace image' });
  await expect(replace).toBeDisabled();
  await input.setInputFiles({ name: 'invalid.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a unsupported') });
  await expect(page.getByRole('alert')).toContainText('Choose a JPG');
  await input.setInputFiles({ name: 'oversized.png', mimeType: 'image/png', buffer: Buffer.alloc(5_000_001) });
  await expect(page.getByRole('alert')).toContainText('exceeds 5 MB');
  await input.setInputFiles({ name: 'corrupt.png', mimeType: 'image/png', buffer: Buffer.from('invalid') });
  await expect(page.getByRole('alert')).toContainText('could not be opened');
  await input.setInputFiles({ name: 'valid.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByRole('img', { name: 'Selected image preview' })).toBeVisible();
  await expect(replace).toBeEnabled();
  await page.getByRole('button', { name: 'Remove image' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Remove this product image?' });
  await expect(confirmation.getByRole('button', { name: 'Confirm removal' })).toBeEnabled();
  await confirmation.getByRole('button', { name: 'Cancel' }).click();

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if ([390, 1440].includes(width)) await page.screenshot({ path: info.outputPath(`product-details-${width}.png`) });
  }
  await page.getByRole('link', { name: 'Back to products' }).click();
  await expect(search(page)).toHaveValue('zero');
  await search(page).fill('');
  await page.getByRole('link', { name: 'View details for Available Stock' }).click();
  await expect(page.getByRole('button', { name: 'Add image' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Remove image' })).toBeDisabled();
  expect(apiCalls).toHaveLength(0);

  await page.goto(`/products/${randomUUID()}`);
  await expect(page.getByText('This product is missing or inactive.')).toBeVisible();
  await page.getByRole('link', { name: 'Back to products' }).click();
  await expect(page).toHaveURL(/products$/);
});

test('opens images independently and supports desktop zoom, Escape and browser Back', async ({ page }) => {
  await mockViewerImage(page);
  await signIn(page);
  const trigger = page.getByRole('button', { name: 'View image for Zero Stock' });
  await trigger.click();
  const viewer = page.getByRole('dialog', { name: 'Product image for Zero Stock' });
  await expect(viewer).toBeVisible();
  await expect(page).toHaveURL(/products#product-image$/);
  const image = viewer.getByRole('img');
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1200);
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden');
  await viewer.getByRole('button', { name: 'Zoom in' }).click();
  await expect(image).toHaveCSS('transform', 'matrix(1.5, 0, 0, 1.5, 0, 0)');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('');
  await trigger.click();
  await page.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.goForward();
  await expect(viewer).toBeVisible();
  await viewer.getByRole('button', { name: 'Close image' }).click();
  await expect(viewer).toHaveCount(0);
});

test.describe('touch viewer', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 850 } });

  test('supports double-tap, pinch and pan on a mobile viewport', async ({ page, context }) => {
    await mockViewerImage(page);
    await signIn(page);
    await page.getByRole('button', { name: 'View image for Zero Stock' }).tap();
    const viewer = page.getByRole('dialog', { name: 'Product image for Zero Stock' });
    const image = viewer.getByRole('img');
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1200);
    const stage = viewer.locator('.product-viewer-stage');
    const client = await context.newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: number[]) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((x, id) => ({ x, y: 400, id })) });
    for (let count = 0; count < 2; count++) {
      await touch('touchStart', [195]);
      await touch('touchEnd', []);
    }
    await expect(image).toHaveCSS('transform', 'matrix(2.5, 0, 0, 2.5, 0, 0)');
    await touch('touchStart', [195]);
    await touch('touchMove', [250]);
    await touch('touchEnd', []);
    await expect(image).toHaveCSS('transform', 'matrix(2.5, 0, 0, 2.5, 55, 0)');
    await touch('touchStart', [160, 220]);
    await touch('touchMove', [130, 250]);
    await touch('touchEnd', []);
    await expect.poll(() => image.evaluate((element) => new DOMMatrix(getComputedStyle(element).transform).a)).toBeGreaterThan(2.5);
    await expect(stage).toBeVisible();
    await viewer.getByRole('button', { name: 'Close image' }).tap();
    await expect(viewer).toHaveCount(0);
  });
});

test('distinguishes failed sync, empty inventory and stale offline browsing', async ({ page, context }) => {
  let fail = true;
  await page.route(snapshot, (route) => fail ? route.fulfill({ status: 503 }) : route.fulfill({ json: data('0', [first, second], [alpha]) }));
  await signIn(page);
  await expect(page.getByText('Inventory is unavailable.', { exact: false })).toBeVisible();
  await expect(page.getByText('No active products in inventory.')).toHaveCount(0);
  fail = false;
  await refreshFromSync(page);
  await expect(page.getByText(alpha.name)).toBeVisible();
  await company(page).selectOption(second.id);
  await expect(page.getByText('No products for this company.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await context.setOffline(true);
  await expect(page.getByText('Cached stock and MRP may be outdated.')).toBeVisible();
  await expect(page.getByText(alpha.name)).toBeVisible();
  await expect(page.getByRole('link', { name: /View details for/ })).toBeVisible();
  await context.setOffline(false);
  await page.route(version, (route) => route.fulfill({ json: { data: { inventoryRevision: '1', customerRevision: '0' } } }));
  await page.route(snapshot, (route) => route.fulfill({ json: data('1', [], []) }));
  await refreshFromSync(page);
  await expect(page.getByText('No active products in inventory.')).toBeVisible();
});

test('loads only near-viewport thumbnails and measures representative local search', async ({ page }) => {
  const companies = Array.from({ length: 10 }, (_, index) => ({ id: randomUUID(), name: `Test Company ${index}` }));
  const products = Array.from({ length: 323 }, (_, index) => ({ ...product(`Test Medicine ${index}`, companies[index % 10].id), imagePath: `images/lazy-${index}.png` }));
  const requestedImages = new Set<string>();
  await page.route('**/product-images/images/lazy-*.png', (route) => {
    requestedImages.add(route.request().url());
    return route.fulfill({ contentType: 'image/png', body: png });
  });
  await page.route(snapshot, (route) => route.fulfill({ json: data('0', companies, products) }));
  await signIn(page);
  await expect(page.getByText('Test Medicine 322', { exact: true })).toBeVisible();
  const thumbnails = page.locator('.product-image img[loading=lazy][decoding=async]');
  await expect(thumbnails).toHaveCount(products.length);
  await expect.poll(() => requestedImages.size).toBeGreaterThan(0);
  expect(requestedImages.size).toBeLessThan(products.length);
  const calls: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/v1/')) calls.push(request.url()); });
  const measurement = await page.evaluate(async (companyId) => {
    const module = '/src/lib/sync/repository.ts';
    const { browseCachedInventory } = await import(module) as typeof import('../src/lib/sync/repository');
    const samples = [];
    for (let index = 0; index < 24; index++) {
      const start = performance.now();
      const result = await browseCachedInventory(index % 2 === 0 ? '' : companyId, 'medicine 3');
      if (!result.available || !result.data.products.length) throw new Error('Unexpected benchmark result');
      samples.push(performance.now() - start);
    }
    samples.sort((a, b) => a - b);
    return { median: samples[12], p95: samples[22] };
  }, companies[0].id);
  expect(calls).toHaveLength(0);
  console.log(`IndexedDB search (323 products, 10 companies, 24 lookups): median ${measurement.median.toFixed(1)} ms, p95 ${measurement.p95.toFixed(1)} ms`);
});

test('compresses and retries a managed upload, then replaces and removes it from IndexedDB', async ({ page }) => {
  const item = { ...alpha, imageUrl: null, imageUpdatedAt: null, imageVersion: '0' };
  let revision = 0;
  let firstRequest: string | undefined;
  let requests = 0;
  const variants: string[] = [];
  await page.route(snapshot, (route) => route.fulfill({ json: data('0', [first], [item]) }));
  await page.route('https://ik.imagekit.io/fixture/**', (route) => {
    variants.push(route.request().url());
    return route.fulfill({ contentType: 'image/png', body: png });
  });
  await page.route(`**/api/v1/products/${item.id}/image`, async (route) => {
    requests++;
    const request = route.request();
    const removal = request.method() === 'DELETE';
    if (removal) {
      expect(request.postDataJSON().expectedImageVersion).toBe(String(revision));
    } else {
      const form = await new Request('http://fixture.invalid', {
        method: 'POST',
        headers: { 'content-type': request.headers()['content-type'] },
        body: new Uint8Array(request.postDataBuffer()!),
      }).formData();
      expect(form.get('expectedImageVersion')).toBe(String(revision));
      const file = form.get('image') as File;
      expect(file.type).toBe('image/webp');
      expect(file.size).toBeLessThanOrEqual(300_000);
      if (requests === 1) {
        firstRequest = String(form.get('mutationRequestId'));
        return route.abort('timedout');
      }
      if (requests === 2) expect(form.get('mutationRequestId')).toBe(firstRequest);
      if (requests === 2) return route.fulfill({ status: 504, body: 'Function invocation timed out' });
      if (requests === 3) expect(form.get('mutationRequestId')).toBe(firstRequest);
      if (requests === 4) expect(form.get('mutationRequestId')).not.toBe(firstRequest);
    }
    revision++;
    return route.fulfill({ json: { data: {
      id: item.id, imagePath: null,
      imageUrl: removal ? null : `https://ik.imagekit.io/fixture/maruti-medilife/products/${item.id}/${randomUUID()}.webp`,
      imageVersion: String(revision), imageUpdatedAt: new Date().toISOString(),
      previousInventoryRevision: String(revision - 1), inventoryRevision: String(revision),
    } } });
  });
  await signIn(page);
  await page.getByRole('link', { name: `View details for ${item.name}` }).click();
  const input = page.locator('input[type=file]');
  const sample = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 800;
    const context = canvas.getContext('2d')!;
    const pixels = context.createImageData(1600, 800);
    let seed = 29;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      pixels.data[i] = seed >>> 24;
      pixels.data[i + 1] = (seed >>> 17) & 255;
      pixels.data[i + 2] = (seed >>> 9) & 255;
      pixels.data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  });
  const compressionStarted = performance.now();
  await input.setInputFiles({ name: 'sample.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(sample, 'base64') });
  await expect(page.getByRole('img', { name: 'Selected image preview' })).toBeVisible();
  const dimensions = await page.getByRole('img', { name: 'Selected image preview' })
    .evaluate(async (element: HTMLImageElement) => {
      await element.decode();
      return [element.naturalWidth, element.naturalHeight];
    });
  expect(dimensions[0]).toBeLessThanOrEqual(1200);
  expect(dimensions[0]).toBe(dimensions[1] * 2);
  console.log(`Local file selection to decoded preview ${(performance.now() - compressionStarted).toFixed(1)} ms. ${await page.getByText(/^Original .*WebP/).textContent()}`);
  expect(requests).toBe(0);
  await page.getByRole('button', { name: 'Add image' }).click();
  await expect(page.getByRole('alert')).toContainText('outcome could not be confirmed');
  await expect(page.getByRole('button', { name: 'Add image' })).toBeDisabled();
  await page.getByRole('navigation', { name: 'Desktop navigation' }).getByRole('link', { name: 'Customers' }).click();
  await expect(page.getByRole('heading', { name: 'Customers', exact: true })).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Retry image operation' }).click();
  await expect(page.getByRole('alert')).toContainText('outcome could not be confirmed');
  await page.getByRole('button', { name: 'Retry image operation' }).click();
  await expect(page.getByText('Product image saved.')).toBeVisible();
  await expect.poll(() => variants.some((url) => url.includes('w-120,') && url.endsWith('&v=1'))).toBe(true);
  expect(variants.some((url) => url.includes('w-1200,'))).toBe(false);
  await page.getByRole('button', { name: `View image for ${item.name}` }).click();
  await expect.poll(() => variants.some((url) => url.includes('w-1200,'))).toBe(true);
  await page.getByRole('button', { name: 'Close image' }).click();

  await input.setInputFiles({ name: 'replacement.png', mimeType: 'image/png', buffer: png });
  await page.getByRole('button', { name: 'Replace image' }).click();
  await page.getByRole('button', { name: 'Confirm replacement' }).click();
  await expect(page.getByText('Product image saved.')).toBeVisible();
  await expect.poll(() => variants.some((url) => url.includes('w-120,') && url.endsWith('&v=2'))).toBe(true);
  await page.getByRole('button', { name: 'Remove image' }).click();
  await page.getByRole('button', { name: 'Confirm removal' }).click();
  await expect(page.getByText('Product image removed.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add image' })).toBeDisabled();
  await expect(page.locator('[data-image-fallback]')).toBeVisible();
  expect(requests).toBe(5);
});

test('orients JPEG, strips its metadata, accepts WebP and rejects unsafe sources and encoders', async ({ page }) => {
  const requireBackend = createRequire(new URL('../../backend/package.json', import.meta.url));
  const sharp = requireBackend('sharp');
  const source = sharp({ create: { width: 160, height: 80, channels: 3, background: '#9c5421' } });
  const jpeg: Buffer = await source.clone().withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const webp: Buffer = await source.clone().webp().toBuffer();
  expect((await sharp(jpeg).metadata()).orientation).toBe(6);
  await signIn(page);
  await page.getByRole('link', { name: 'View details for Available Stock' }).click();
  const input = page.locator('input[type=file]');
  const preview = page.getByRole('img', { name: 'Selected image preview' });
  await input.setInputFiles({ name: 'rotated.jpeg', mimeType: 'image/jpeg', buffer: jpeg });
  const output = await preview.evaluate(async (img: HTMLImageElement) => {
    const image = await fetch(img.src);
    return Array.from(new Uint8Array(await image.arrayBuffer()));
  });
  const metadata = await sharp(Buffer.from(output)).metadata();
  expect([metadata.format, metadata.width, metadata.height]).toEqual(['webp', 80, 160]);
  expect(metadata.exif).toBeUndefined();
  await input.setInputFiles({ name: 'small.webp', mimeType: 'image/webp', buffer: webp });
  await expect(page.getByText(/160.*80 pixels/)).toBeVisible();
  const wide = Buffer.from(png);
  wide.writeUInt32BE(25_000, 16);
  wide.writeUInt32BE(25_000, 20);
  await input.setInputFiles({ name: 'oversized.png', mimeType: 'image/png', buffer: wide });
  await expect(page.getByRole('alert')).toContainText('at most 24 megapixels');
  const animated = Buffer.concat([png.subarray(0, 33), Buffer.from([0, 0, 0, 0, 97, 99, 84, 76, 0, 0, 0, 0]), png.subarray(33)]);
  await input.setInputFiles({ name: 'animated.png', mimeType: 'image/png', buffer: animated });
  await expect(page.getByRole('alert')).toContainText('Animated images are unsupported');
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function(callback) { encode.call(this, callback, 'image/png'); };
  });
  await input.setInputFiles({ name: 'still.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByRole('alert')).toContainText('cannot encode WebP');
  await expect(preview).toBeVisible();
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await expect(preview).toHaveCount(0);
});

test('signing out during upload discards the preview and ignores its late response', async ({ page }) => {
  const item = { ...alpha, imageUrl: null, imageUpdatedAt: null, imageVersion: '0' };
  await page.route(snapshot, (route) => route.fulfill({ json: data('0', [first], [item]) }));
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const imageEndpoint = `**/api/v1/products/${item.id}/image`;
  await page.route(imageEndpoint, async (route) => {
    await hold;
    await route.fulfill({ json: { data: {
      id: item.id, imagePath: null, imageVersion: '1', imageUpdatedAt: new Date().toISOString(),
      imageUrl: `https://ik.imagekit.io/fixture/maruti-medilife/products/${item.id}/${randomUUID()}.webp`,
      previousInventoryRevision: '0', inventoryRevision: '1',
    } } }).catch(() => undefined);
  });
  await signIn(page);
  await page.getByRole('link', { name: `View details for ${item.name}` }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: png });
  const preview = page.getByRole('img', { name: 'Selected image preview' });
  const previewUrl = await preview.getAttribute('src');
  const upload = page.waitForRequest(imageEndpoint);
  await page.getByRole('button', { name: 'Add image' }).click();
  await upload;
  try {
    await expect(page.getByRole('status').filter({ hasText: /Uploading image|Waiting for image confirmation/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add image' })).toBeDisabled();
    await page.getByRole('button', { name: 'Account' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('You are signed out.', { exact: true })).toBeVisible();
  } finally {
    release();
  }
  await expect(preview).toHaveCount(0);
  expect(await page.evaluate(async (url) => {
    const module = '/src/lib/db/cache.ts';
    const { catalogCache } = await import(module) as typeof import('../src/lib/db/cache');
    const previewReadable = await fetch(url!).then(() => true, () => false);
    return { products: await catalogCache.products.count(), previewReadable };
  }, previewUrl)).toEqual({ products: 0, previewReadable: false });
});
