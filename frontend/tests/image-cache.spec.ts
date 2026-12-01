import { get } from 'node:https';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { imageFixtureBrowserArgs } from './image-test-options';

test.skip(process.env.MARUTI_IMAGE_CACHE_TEST !== '1', 'Requires the isolated HTTPS image server and production preview.');

const endpoint = 'https://imagekit.fixture.test/account';
const thumbnailCache = 'maruti-product-thumbnails-v1';
const fullCache = 'maruti-product-full-images-v1';
const uuid = (value: number) => '00000000-0000-4000-8000-' + String(value).padStart(12, '0');
const company = { id: uuid(800), name: 'Fixture Image Company' };
const item = (value: number, image = value, version = '1') => ({
  id: uuid(value), companyId: company.id, name: 'Fixture photo ' + value, packing: 'Box', mrp: '12.00',
  stockQuantity: 8, imagePath: null, imageVersion: version, imageUpdatedAt: new Date().toISOString(),
  imageUrl: image ? endpoint + '/maruti-medilife-test/products/' + uuid(value) + '/' + uuid(image) + '.webp' : null,
});
const variant = (product: ReturnType<typeof item>, size = 120) =>
  product.imageUrl + '?tr=w-' + size + ',h-' + size + ',c-at_max,f-webp&v=' + product.imageVersion;

function fixture(path: string) {
  return new Promise<string>((resolve, reject) => {
    get('https://127.0.0.1:5302' + path, { rejectUnauthorized: false }, (response) => {
      response.setEncoding('utf8');
      let body = '';
      response.on('data', (chunk: string) => { body += chunk; });
      response.on('end', () => resolve(body));
      response.on('error', reject);
    }).on('error', reject);
  });
}

const metrics = async () => JSON.parse(await fixture('/metrics')) as {
  calls: string[]; active: number; peak: number; thumbnailBytes: number; fullBytes: number;
};
const keys = (page: Page, name: string) => page.evaluate(async (name) =>
  await caches.has(name) ? (await (await caches.open(name)).keys()).map((request) => request.url) : [], name);
const show = (page: Page, url: string) => page.evaluate((url) => new Promise<boolean>((resolve) => {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => resolve(true);
  img.onerror = () => resolve(false);
  img.src = url;
}), url);
const scope = (page: Page) => page.getByRole('region', { name: 'Product images' });
const sync = (page: Page) => page.getByRole('navigation', { name: 'Desktop navigation' }).getByRole('link', { name: 'Data synchronization' });
const message = (page: Page, data: object) => page.evaluate((data) => new Promise((resolve) => {
  const channel = new MessageChannel();
  channel.port1.onmessage = ({ data }) => { channel.port1.close(); resolve(data); };
  navigator.serviceWorker.controller!.postMessage(data, [channel.port2]);
}), data);

async function signIn(page: Page, getProducts: () => ReturnType<typeof item>[], getRevision = () => '1') {
  await page.route('**/api/v1/sync/version', (route) =>
    route.fulfill({ json: { data: { inventoryRevision: getRevision(), customerRevision: '0' } } }));
  await page.route('**/api/v1/inventory/snapshot', (route) => route.fulfill({ json: { data: {
    inventoryRevision: getRevision(), snapshotAt: new Date().toISOString(), companies: [company], products: getProducts(),
  } } }));
  await page.goto('/login');
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

test('counts real HTTPS requests across navigation, viewer, restart, sync and logout', async ({ page, context }) => {
  const initial = item(1);
  let products = [initial, item(2, 0)];
  let revision = '1';
  await fixture('/reset');
  await signIn(page, () => products, () => revision);
  await page.getByRole('link', { name: 'Products', exact: true }).click();
  const image = () => page.getByRole('button', { name: 'View image for Fixture photo 1' });
  await expect(image()).toBeVisible();
  expect((await metrics()).calls).toHaveLength(1);
  await expect.poll(() => keys(page, thumbnailCache)).toEqual([variant(initial)]);
  expect(await keys(page, fullCache)).toEqual([]);
  await page.reload();
  await expect(image()).toBeVisible();
  await page.getByRole('searchbox').fill('Fixture photo');
  await expect(image()).toBeVisible();
  expect((await metrics()).calls).toHaveLength(1);
  const reopened = await context.newPage();
  await reopened.goto('/products');
  await expect(reopened.getByRole('button', { name: 'View image for Fixture photo 1' })).toBeVisible();
  await reopened.close();
  expect((await metrics()).calls).toHaveLength(1);
  await image().click();
  const viewer = page.getByRole('dialog', { name: 'Product image for Fixture photo 1' });
  await expect(viewer.getByRole('img', { name: 'Fixture photo 1' })).toBeVisible();
  await expect.poll(() => keys(page, fullCache)).toEqual([variant(initial, 1200)]);
  await viewer.getByRole('button', { name: 'Close image' }).click();
  await image().click();
  await expect(viewer).toBeVisible();
  await viewer.getByRole('button', { name: 'Close image' }).click();
  expect((await metrics()).calls).toHaveLength(2);
  await page.getByRole('link', { name: 'Orders', exact: true }).click();
  await page.getByRole('link', { name: 'New order' }).click();
  const orderThumbnail = page.getByRole('list', { name: 'Available products' }).locator('img');
  await expect(orderThumbnail).toHaveAttribute('src', variant(initial));
  await expect.poll(() => orderThumbnail.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(120);
  expect((await metrics()).calls).toHaveLength(2);
  await sync(page).click();
  await expect(scope(page)).toContainText('1 of 1');
  await expect(scope(page).getByRole('button', { name: 'Download missing thumbnails' })).toBeDisabled();
  await page.evaluate(async () => {
    await fetch('/__test-publish-worker', { method: 'POST' });
    await (await navigator.serviceWorker.ready).update();
  });
  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Update Now' }).click();
  await reloaded;
  await expect(scope(page)).toContainText('1 of 1');
  expect((await metrics()).calls).toHaveLength(2);
  const measured = await metrics();
  console.log(`HTTPS fixture requests: first thumbnail 1, reload and search 0, first viewer 1, repeat viewer 0. Thumbnail ${measured.thumbnailBytes} bytes, full size ${measured.fullBytes} bytes.`);

  products = [{ ...initial, stockQuantity: 0, mrp: '14.00' }, item(2, 0)];
  revision = '2';
  await page.getByRole('button', { name: 'Refresh data' }).click();
  await expect(page.getByRole('heading', { name: 'All data up to date' })).toBeVisible();
  expect(await keys(page, thumbnailCache)).toEqual([variant(initial)]);
  expect(await keys(page, fullCache)).toEqual([variant(initial, 1200)]);
  expect((await metrics()).calls).toHaveLength(2);

  products = [item(2, 0)];
  revision = '3';
  await page.getByRole('button', { name: 'Refresh data' }).click();
  await expect(scope(page)).toContainText('0 of 0');
  expect(await keys(page, thumbnailCache)).toEqual([variant(initial)]);
  products = [initial, item(2, 0)];
  revision = '4';
  await page.getByRole('button', { name: 'Refresh data' }).click();
  await expect(scope(page)).toContainText('1 of 1');

  const otherTab = await context.newPage();
  await otherTab.goto('/products');
  await otherTab.getByRole('button', { name: 'View image for Fixture photo 1' }).click();
  const oldViewer = otherTab.getByRole('dialog', { name: 'Product image for Fixture photo 1' });
  await expect(oldViewer).toBeVisible();
  const replacement = item(1, 99, '2');
  products = [replacement];
  revision = '5';
  await page.getByRole('button', { name: 'Refresh data' }).click();
  await expect.poll(() => keys(page, thumbnailCache)).not.toContain(variant(initial));
  await expect(oldViewer).toHaveCount(0);
  expect(await keys(page, fullCache)).toEqual([]);
  await otherTab.close();
  await expect(scope(page)).toContainText(/(?:0|1) of 1/);
  const download = scope(page).getByRole('button', { name: 'Download missing thumbnails' });
  if (await download.isEnabled()) await download.click();
  await expect(scope(page)).toContainText('1 of 1');
  expect((await metrics()).calls).toHaveLength(3);
  await context.setOffline(true);
  expect(await show(page, variant(replacement))).toBe(true);
  expect(await show(page, variant(item(42)))).toBe(false);
  await page.getByRole('link', { name: 'Products', exact: true }).click();
  await image().click();
  await expect(viewer).toContainText('Full-size image unavailable');
  await expect(viewer.getByRole('img', { name: 'Fixture photo 1' })).toBeVisible();
  await viewer.getByRole('button', { name: 'Close image' }).click();
  await context.setOffline(false);

  await sync(page).click();
  const beforeRemoval = (await metrics()).calls.length;
  products = [item(1, 0, '3')];
  revision = '6';
  await page.getByRole('button', { name: 'Refresh data' }).click();
  await expect.poll(() => keys(page, thumbnailCache)).toEqual([]);
  await expect(scope(page)).toContainText('0 of 0');
  expect((await metrics()).calls).toHaveLength(beforeRemoval);
  expect(await show(page, variant(item(42)))).toBe(true);
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You are signed out.', { exact: true })).toBeVisible();
  await expect.poll(() => keys(page, thumbnailCache)).toEqual([]);
});

test('queues only missing thumbnails, rejects invalid images, and clears only image entries', async ({ page }) => {
  await fixture('/reset?delay=100');
  const products = [1, 2, 3, 4, 5, 6, 404, 500, 501].map((value) => item(value));
  await signIn(page, () => [...products, item(22, 0)]);
  await sync(page).click();
  await expect(scope(page)).toContainText('0 of 9');
  expect(await show(page, variant(products[0]))).toBe(true);
  await expect(scope(page)).toContainText('1 of 9');
  await scope(page).getByRole('button', { name: 'Download missing thumbnails' }).click();
  await expect(scope(page)).toContainText('Some thumbnails could not be saved');
  await expect(scope(page)).toContainText('6 of 9');
  expect((await metrics()).peak).toBeLessThanOrEqual(4);
  expect(await keys(page, fullCache)).toEqual([]);
  const first = await metrics();
  expect(first.calls).toHaveLength(9);
  console.log(`Manual thumbnail run: 8 requests for 8 missing thumbnails, ${first.peak} concurrent, 3 failures, ${6 * first.thumbnailBytes} bytes retained.`);
  await scope(page).getByRole('button', { name: 'Download missing thumbnails' }).click();
  await expect(scope(page)).toContainText('Some thumbnails could not be saved');
  expect((await metrics()).calls.length - first.calls.length).toBe(3);
  await scope(page).getByRole('button', { name: 'Clear image cache' }).click();
  await page.getByRole('button', { name: 'Clear downloaded images' }).click();
  await expect(scope(page)).toContainText('0 of 9');
  expect(await keys(page, thumbnailCache)).toEqual([]);
  await expect(page.getByRole('region', { name: 'Inventory' })).toContainText('10');
  await expect(page.getByRole('region', { name: 'Customers' })).toContainText('Active customers');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test('deduplicates loads, expires old responses, and stops cancelled or invalidated writes', async ({ page, context }) => {
  const products = [10, 11, 12, 13, 14, 15].map((id) => item(id));
  await fixture('/reset?delay=400');
  await signIn(page, () => products);
  await sync(page).click();
  await expect(scope(page)).toContainText('0 of 6');
  const first = variant(products[0]);
  expect(await Promise.all([show(page, first), show(page, first)])).toEqual([true, true]);
  expect((await metrics()).calls).toHaveLength(1);
  await page.evaluate(async ({ name, url }) => {
    const cache = await caches.open(name);
    const response = (await cache.match(url))!;
    const headers = new Headers(response.headers);
    headers.set('x-maruti-image-stored', '1');
    await cache.put(url, new Response(await response.blob(), { headers }));
  }, { name: thumbnailCache, url: first });
  expect(await message(page, { type: 'MARUTI_IMAGE_PREFETCH', url: first, id: 'expired-fixture' })).toEqual({ status: 200, stored: true });
  expect((await metrics()).calls).toHaveLength(2);
  expect(await show(page, first.replace('/account/', '/unapproved/'))).toBe(true);
  expect(await keys(page, thumbnailCache)).toEqual([first]);

  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => {
    const state = globalThis as typeof globalThis & { originalCachePut?: typeof Cache.prototype.put };
    state.originalCachePut = Cache.prototype.put;
    Object.defineProperty(Cache.prototype, 'put', { configurable: true, value: async () => {
      throw new DOMException('Fixture quota exceeded', 'QuotaExceededError');
    } });
  });
  const quotaUrl = variant(products[1]);
  expect(await show(page, quotaUrl)).toBe(true);
  expect(await keys(page, thumbnailCache)).toEqual([first]);
  await worker.evaluate(() => {
    const state = globalThis as typeof globalThis & { originalCachePut?: typeof Cache.prototype.put };
    Object.defineProperty(Cache.prototype, 'put', { configurable: true, writable: true, value: state.originalCachePut });
    delete state.originalCachePut;
  });

  await fixture('/reset?delay=1200');
  const candidate = variant(products[2]);
  const pending = show(page, candidate);
  await expect.poll(async () => (await metrics()).calls.length).toBe(1);
  const invalidated = await message(page, { type: 'MARUTI_IMAGE_INVALIDATE', urls: [candidate] });
  expect(invalidated).toBe(true);
  expect(await pending).toBe(false);
  expect(await keys(page, thumbnailCache)).toEqual([first]);
  await fixture('/reset?delay=1200');
  await scope(page).getByRole('button', { name: 'Download missing thumbnails' }).click();
  await expect.poll(async () => (await metrics()).active).toBeGreaterThan(0);
  await scope(page).getByRole('button', { name: 'Cancel download' }).click();
  await expect(scope(page)).toContainText('Download stopped');
  await expect.poll(async () => (await metrics()).active).toBe(0);
  expect(await keys(page, thumbnailCache)).toEqual([first]);
});

test('enforces independent configured limits in the production worker', async ({ page }) => {
  test.skip(process.env.MARUTI_IMAGE_CACHE_LIMITS_TEST !== '1', 'Requires a build with limits two thumbnails and one full image.');
  const products = [20, 21, 22].map((id) => item(id));
  await fixture('/reset');
  await signIn(page, () => products);
  for (const product of products) expect(await show(page, variant(product))).toBe(true);
  expect(await keys(page, thumbnailCache)).toEqual(products.slice(1).map((product) => variant(product)));
  for (const product of products.slice(0, 2)) expect(await show(page, variant(product, 1200))).toBe(true);
  expect(await keys(page, fullCache)).toEqual([variant(products[1], 1200)]);
  expect(await keys(page, thumbnailCache)).toEqual(products.slice(1).map((product) => variant(product)));
});

test('retains images through a browser restart and invalidates local image mutation deltas', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'maruti-image-browser-'));
  const launch = () => chromium.launchPersistentContext(profile, {
    channel: process.env.MARUTI_BROWSER_CHANNEL || undefined,
    args: imageFixtureBrowserArgs,
    baseURL: 'http://localhost:5301',
  });
  let context: BrowserContext | undefined;
  const initial = item(30);
  const next = item(30, 31, '2');
  await fixture('/reset');
  try {
    context = await launch();
    let page = context.pages()[0];
    await signIn(page, () => [initial]);
    await page.getByRole('link', { name: 'Products', exact: true }).click();
    await expect(page.getByRole('button', { name: 'View image for Fixture photo 30' })).toBeVisible();
    expect(await show(page, variant(initial, 1200))).toBe(true);
    const cookies = await context.cookies();
    await context.close();

    context = await launch();
    await context.addCookies(cookies);
    page = context.pages()[0];
    await page.goto('/products');
    await expect(page.getByRole('button', { name: 'View image for Fixture photo 30' })).toBeVisible();
    expect(await show(page, variant(initial, 1200))).toBe(true);
    expect((await metrics()).calls).toHaveLength(2);
    await page.getByRole('link', { name: 'View details for Fixture photo 30' }).click();
    await page.route('**/api/v1/products/*/image', (route) => {
      const removed = route.request().method() === 'DELETE';
      return route.fulfill({ json: { data: {
        id: initial.id, imagePath: null, imageUrl: removed ? null : next.imageUrl,
        imageVersion: removed ? '3' : '2', imageUpdatedAt: new Date().toISOString(),
        previousInventoryRevision: removed ? '2' : '1', inventoryRevision: removed ? '3' : '2',
      } } });
    });
    await page.locator('input[type=file]').setInputFiles({ name: 'sample.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64') });
    await page.getByRole('button', { name: 'Replace image' }).click();
    await page.getByRole('button', { name: 'Confirm replacement' }).click();
    await expect(page.getByText('Product image saved.')).toBeVisible();
    await expect.poll(() => keys(page, thumbnailCache)).toEqual([variant(next)]);
    expect(await keys(page, fullCache)).toEqual([]);
    await page.getByRole('button', { name: 'Remove image' }).click();
    await page.getByRole('button', { name: 'Confirm removal' }).click();
    await expect(page.getByText('Product image removed.')).toBeVisible();
    await expect.poll(() => keys(page, thumbnailCache)).toEqual([]);
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});
