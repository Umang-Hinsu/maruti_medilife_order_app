import { randomUUID } from 'node:crypto';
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
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search products or companies' });
const company = (page: Page) => page.getByRole('combobox', { name: 'Company' });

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
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64'),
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
  await page.getByRole('button', { name: 'Refresh inventory' }).click();
  await expect(company(page)).toHaveValue('');
  await expect(company(page).getByRole('option', { name: second.name })).toHaveCount(0);
  await expect(page.getByText('New item')).toBeVisible();
  await expect(page.getByText(beta.name)).toHaveCount(0);
  const row = page.getByRole('row', { name: /Alpha tablets/ });
  await expect(row).toContainText('₹62.50');
  await expect(row.getByRole('cell', { name: '7', exact: true })).toBeVisible();
  expect(apiCalls.map((url) => new URL(url).pathname)).toEqual(['/api/v1/sync/version', '/api/v1/inventory/snapshot']);
});

test('validates edits, keeps the cache on API failure and uses a confirmed image delta', async ({ page }, info) => {
  let patches = 0;
  await page.route('**/product-images/**', (route) => route.fulfill({ status: 404 }));
  await page.route('**/api/v1/products/*/image', async (route) => {
    patches++;
    const id = new URL(route.request().url()).pathname.split('/').at(-2);
    if (patches === 1) {
      await route.fulfill({ status: 500 });
      return;
    }
    await route.fulfill({ json: { data: {
      id, imagePath: route.request().postDataJSON().imagePath, previousInventoryRevision: '0', inventoryRevision: '1',
    } } });
  });
  await signIn(page);
  const row = page.getByRole('row', { name: /Zero Stock/ });
  await expect(row.locator('[data-image-fallback]')).toBeVisible();
  await row.getByRole('button', { name: 'Edit image for Zero Stock' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit product image' });
  const input = editor.getByRole('textbox', { name: 'Image path' });
  await expect(input).toHaveValue('images/zero.png');
  await page.screenshot({ path: info.outputPath('inventory-image-editor.png') });
  await input.fill('../escape.png');
  await editor.getByRole('button', { name: 'Save image' }).click();
  await expect(editor.getByRole('alert')).toContainText('Enter a relative image path');
  expect(patches).toBe(0);
  await input.fill('images/replacement.png');
  await editor.getByRole('button', { name: 'Save image' }).click();
  await expect(editor.getByRole('alert')).toContainText('Could not save');
  await expect(input).toHaveValue('images/replacement.png');
  await editor.getByRole('button', { name: 'Save image' }).click();
  await expect(editor).toBeHidden();
  await row.getByRole('button', { name: 'Edit image for Zero Stock' }).click();
  await expect(input).toHaveValue('images/replacement.png');
  expect(patches).toBe(2);
});

test('distinguishes failed sync, empty inventory and stale offline browsing', async ({ page, context }) => {
  let fail = true;
  await page.route(snapshot, (route) => fail ? route.fulfill({ status: 503 }) : route.fulfill({ json: data('0', [first, second], [alpha]) }));
  await signIn(page);
  await expect(page.getByText('Inventory is unavailable.', { exact: false })).toBeVisible();
  await expect(page.getByText('No active products in inventory.')).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Refresh inventory' }).click();
  await expect(page.getByText(alpha.name)).toBeVisible();
  await company(page).selectOption(second.id);
  await expect(page.getByText('No products for this company.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await context.setOffline(true);
  await expect(page.getByText('Cached stock and MRP may be outdated.')).toBeVisible();
  await expect(page.getByText(alpha.name)).toBeVisible();
  await expect(page.getByRole('button', { name: /Edit image/ })).toBeDisabled();
  await context.setOffline(false);
  await page.route(version, (route) => route.fulfill({ json: { data: { inventoryRevision: '1', customerRevision: '0' } } }));
  await page.route(snapshot, (route) => route.fulfill({ json: data('1', [], []) }));
  await expect(page.getByRole('button', { name: 'Refresh inventory' })).toBeEnabled();
  await page.getByRole('button', { name: 'Refresh inventory' }).click();
  await expect(page.getByText('No active products in inventory.')).toBeVisible();
});

test('measures the local substring search with a representative cache', async ({ page }) => {
  const companies = Array.from({ length: 10 }, (_, index) => ({ id: randomUUID(), name: `Test Company ${index}` }));
  const products = Array.from({ length: 323 }, (_, index) => product(`Test Medicine ${index}`, companies[index % 10].id));
  await page.route(snapshot, (route) => route.fulfill({ json: data('0', companies, products) }));
  await signIn(page);
  await expect(page.getByText('Test Medicine 322', { exact: true })).toBeVisible();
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
