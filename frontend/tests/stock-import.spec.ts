import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';
import { expect, test, waitForDataSync } from './browser-test';

const fixtureRequire = createRequire(new URL('../../backend/package.json', import.meta.url));
const workbook = (replacement = false) => {
  const { utils, write } = fixtureRequire('xlsx');
  const book = utils.book_new();
  utils.book_append_sheet(book, utils.aoa_to_sheet([
    [], [], [], [], [], [], [], ['Product', 'Packing', 'Closing', 'MRP'],
    ['Fixture Pharma'], ['Available Stock', '5', 3, replacement ? 9 : 8.25], ['Zero Stock', '10', 0, 12.30], [null, 'Total', 3],
    replacement ? ['Replacement Company'] : ['New Company'],
    [replacement ? 'Replacement Product' : 'New Product', 'Box', 2, 15], [null, 'Total', 2], [null, 'Total', 5],
  ]), 'Sheet1');
  return write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer;
};
const suffix = '/api/v1/stock-imports';
const confirmUrl = `**${suffix}/confirm`;
const selectedFile = (page: Page) => page.locator('input[type=file]');
const previewButton = (page: Page) => page.getByRole('button', { name: 'Preview workbook' });

async function signIn(page: Page) {
  await page.goto('/stock-import');
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Stock import' })).toBeVisible();
  await waitForDataSync(page);
}

async function choose(page: Page, buffer = workbook(), name = 'Daily Stock.XLS') {
  await selectedFile(page).setInputFiles({ name, mimeType: 'application/vnd.ms-excel', buffer });
}

async function approve(page: Page) {
  await page.getByRole('button', { name: 'Review and confirm' }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirm stock replacement' });
  const confirm = dialog.getByRole('button', { name: 'Confirm stock import' });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await confirm.click();
}

test('validates file selection, renders workbook errors and resets a replaced preview', async ({ page, context }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.screenshot({ path: info.outputPath('import-mobile.png') });
  await expect(previewButton(page)).toBeDisabled();
  await choose(page, Buffer.from('demo'), 'wrong.csv');
  await expect(page.getByRole('alert')).toHaveText('Choose an .xls or .xlsx workbook.');
  await choose(page, Buffer.alloc(0));
  await expect(page.getByRole('alert')).toHaveText('The selected workbook is empty.');
  await choose(page, Buffer.alloc(3_500_001));
  await expect(page.getByRole('alert')).toContainText('upload limit');
  await choose(page, Buffer.from('Invalid Excel contents'));
  await previewButton(page).click();
  await expect(page.getByRole('heading', { name: /Workbook validation errors/ })).toBeVisible();
  await choose(page);
  await previewButton(page).click();
  await expect(page.getByRole('heading', { name: 'Inventory preview' })).toBeVisible();
  await expect(page.getByText('New companies')).toBeVisible();
  await expect(page.getByText('MRP changes')).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: info.outputPath('import-desktop.png') });
  await page.getByRole('button', { name: 'Review and confirm' }).click();
  await page.screenshot({ path: info.outputPath('import-confirm.png') });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Inventory preview' })).toBeVisible();
  await choose(page, workbook(), 'Replaced.xlsx');
  await expect(page.getByRole('heading', { name: 'Inventory preview' })).toHaveCount(0);
  await context.setOffline(true);
  await expect(previewButton(page)).toBeDisabled();
});

test('two users share imported inventory, customer, order and billing changes through the business workflow', async ({ page, browser, baseURL }) => {
  test.skip(process.env.MARUTI_BUSINESS_WORKFLOW !== '1', 'Run against its own isolated fixture.');
  test.setTimeout(60_000);
  const secondary = await browser.newContext({ baseURL });
  try {
    const other = await secondary.newPage();
    const metrics: Record<string, { ms?: number; bytes: number; sql: number }> = {};
    async function measure(target: Page, label: string, path: RegExp, action: () => Promise<unknown>) {
      const started = performance.now();
      const response = target.waitForResponse((entry) => path.test(new URL(entry.url()).pathname));
      await action();
      const result = await response;
      const bytes = (await result.body()).length;
      metrics[label] = {
        ms: Math.round(performance.now() - started),
        bytes,
        sql: Number(result.headers()['x-fixture-sql-statements']),
      };
      return result;
    }
    const stock = (target: Page) => target.evaluate(async () => {
      const path = '/tests/sync-browser.ts';
      const { inspect } = await import(path) as typeof import('./sync-browser');
      return inspect();
    });
    const count = async (target: Page) => (await stock(target)).products.find(({ name }) => name === 'Available Stock')?.stockQuantity;
    const logout = async (target: Page) => {
      await target.getByRole('button', { name: 'Account', exact: true }).click();
      await target.getByRole('button', { name: 'Sign out' }).click();
      await expect(target).toHaveURL(/\/login$/);
      await expect.poll(async () => (await stock(target)).metadata).toEqual([]);
    };

    await signIn(page);
    await expect.poll(() => count(page)).toBe(5);
    await choose(page);
    expect((await measure(page, 'preview', /stock-imports\/preview$/, () => previewButton(page).click())).ok()).toBe(true);
    await expect(page.getByRole('heading', { name: 'Inventory preview' })).toBeVisible();
    expect(await count(page)).toBe(5);
    expect((await measure(page, 'confirm', /stock-imports\/confirm$/, () => approve(page))).ok()).toBe(true);
    await expect(page.getByText('Inventory cache is up to date.')).toBeVisible();
    expect(await count(page)).toBe(3);
    expect((await stock(page)).products.some(({ name }) => name === 'New Product')).toBe(true);

    await page.goto('/customers');
    await page.getByRole('button', { name: 'Add customer', exact: true }).first().click();
    await page.getByLabel('Party Name').fill('Integration Store');
    await page.getByLabel('Address (optional)', { exact: true }).fill('Original integration address');
    await page.getByRole('button', { name: 'Save customer' }).click();
    await expect(page.getByRole('button', { name: 'Integration Store', exact: true })).toBeVisible();

    await other.goto('/orders/new');
    await other.getByLabel('Username').fill('browser-other');
    await other.locator('#password').fill('test-only password');
    const initialInventory = other.waitForResponse('**/api/v1/inventory/snapshot');
    const initialCustomers = other.waitForResponse('**/api/v1/customers/snapshot');
    await other.getByRole('button', { name: 'Sign in', exact: true }).click();
    for (const [label, pending] of [['inventorySnapshot', initialInventory], ['customerSnapshot', initialCustomers]] as const) {
      const response = await pending;
      const bytes = (await response.body()).length;
      metrics[label] = { bytes, sql: Number(response.headers()['x-fixture-sql-statements']) };
    }
    await other.getByRole('combobox', { name: 'Search customers' }).fill('integration');
    await other.getByRole('option', { name: /Integration Store/ }).click();
    await other.getByRole('button', { name: 'Add Available Stock' }).click();
    await other.getByRole('button', { name: 'Add to order' }).click();
    await secondary.setOffline(true);
    await expect(other.getByRole('button', { name: 'Confirm order' })).toBeDisabled();
    await secondary.setOffline(false);
    expect((await measure(other, 'order', /\/api\/v1\/orders$/, () =>
      other.getByRole('button', { name: 'Confirm order' }).click())).ok()).toBe(true);
    await expect(other.getByRole('heading', { name: /^Order ORD-/ })).toBeVisible();
    await expect.poll(() => count(other)).toBe(2);
    const orderUrl = other.url();
    await other.getByRole('link', { name: 'View order document' }).click();
    const document = other.getByRole('article', { name: 'Printable order document' });
    await expect(document).toContainText('Original integration address');
    await expect(document).toContainText('₹8.25');
    await page.goto('/');
    await expect(page.getByText('Total Bills', { exact: true }).locator('..')).toContainText('3');
    await expect(page.getByText('Pending Billing', { exact: true }).locator('..')).toContainText('2');

    await other.goto(orderUrl);
    const billing = other.getByRole('dialog');
    await other.getByRole('button', { name: 'Mark as billed' }).click();
    await billing.getByLabel('External PharmaCare bill number').fill('PH-INTEGRATION');
    await billing.getByRole('button', { name: 'Confirm billed status' }).click();
    await expect(other.getByText('Order marked as billed.')).toBeVisible();
    expect(await count(other)).toBe(2);
    await other.getByRole('button', { name: 'Order actions', exact: true }).click();
    await other.getByRole('link', { name: 'Edit order' }).click();
    await other.getByRole('button', { name: 'Edit quantity for Available Stock' }).click();
    await other.getByRole('dialog', { name: 'Edit product quantity' }).getByLabel('Quantity', { exact: true }).fill('2');
    await other.getByRole('button', { name: 'Update quantity' }).click();
    await other.getByRole('button', { name: 'Save changes' }).click();
    await expect(other.getByText('External billing reconciliation required in PharmaCare.')).toBeVisible();
    await expect.poll(() => count(other)).toBe(1);
    await other.getByRole('button', { name: 'Acknowledge reconciliation' }).click();
    await billing.getByLabel('Reason').fill('Test external adjustment completed');
    await billing.getByRole('button', { name: 'Confirm acknowledgement' }).click();
    await expect(other.getByText('External reconciliation acknowledged.')).toBeVisible();
    await other.getByRole('button', { name: 'Order actions', exact: true }).click();
    await other.getByRole('button', { name: 'Cancel order', exact: true }).click();
    await other.getByRole('button', { name: 'Confirm cancellation' }).click();
    await expect(other.getByText('Cancelled', { exact: true })).toBeVisible();
    await expect.poll(() => count(other)).toBe(3);

    await page.goto('/stock-import');
    await choose(page, workbook(true));
    await previewButton(page).click();
    await expect(page.getByRole('heading', { name: 'Inventory preview' })).toBeVisible();
    await approve(page);
    await expect(page.getByText('Inventory cache is up to date.')).toBeVisible();
    const products = (await stock(page)).products;
    expect(products).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Available Stock', mrp: '9.00' }),
      expect.objectContaining({ name: 'Zero Stock', imagePath: 'images/zero.png' }),
      expect.objectContaining({ name: 'Replacement Product' }),
    ]));
    expect(products.some(({ name }) => name === 'New Product')).toBe(false);
    await other.goto(orderUrl);
    await other.getByRole('link', { name: 'View order document' }).click();
    await expect(document).toContainText('Original integration address');
    await expect(document).toContainText('₹16.50');
    await logout(page);
    await logout(other);
    console.log('Phase 25 isolated browser measurements:', JSON.stringify(metrics));
  } finally {
    await secondary.close();
  }
});

test('requires a new preview on stale revision and retries the original import UUID after uncertainty', async ({ page }) => {
  await signIn(page);
  await choose(page);
  await previewButton(page).click();
  await expect(page.getByRole('heading', { name: 'Inventory preview' })).toBeVisible();
  let attempts = 0;
  const requestIds: string[] = [];
  await page.route(confirmUrl, (route) => {
    attempts++;
    const payload = route.request().postDataBuffer()?.toString('latin1') ?? '';
    requestIds.push(payload.match(/name="importRequestId"\r\n\r\n([^\r]+)/)?.[1] ?? '');
    if (attempts === 2) return route.abort('timedout');
    return route.fulfill({ status: 409, json: {
      error: { code: 'STALE_INVENTORY_REVISION', message: 'Inventory changed.' }, data: { inventoryRevision: '9' },
    } });
  });
  await approve(page);
  await expect(page.getByRole('alert')).toContainText('Inventory changed after preview.');
  await expect(page.getByRole('heading', { name: 'Inventory preview' })).toHaveCount(0);
  await expect(page.getByText('Daily Stock.XLS', { exact: true })).toBeVisible();
  await previewButton(page).click();
  await expect(page.getByRole('heading', { name: 'Inventory preview' })).toBeVisible();
  await approve(page);
  await expect(page.getByText('The import outcome is unknown.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove workbook' })).toBeDisabled();
  await page.getByRole('button', { name: 'Check connection' }).click();
  await page.getByRole('button', { name: 'Retry original confirmation' }).click();
  await expect(page.getByRole('alert')).toContainText('Inventory changed after preview.');
  expect(requestIds[0]).toMatch(/^[\da-f-]{36}$/);
  expect(requestIds[0]).not.toBe(requestIds[1]);
  expect(requestIds[1]).toBe(requestIds[2]);
});

test('keeps confirmed success visible when cache sync fails and retries only synchronization', async ({ page }) => {
  await signIn(page);
  await choose(page);
  await previewButton(page).click();
  await expect(page.getByRole('heading', { name: 'Inventory preview' })).toBeVisible();
  let confirms = 0;
  let snapshots = 0;
  let fail = true;
  const result = {
    id: 'c1177f51-2082-4e1a-88bc-eb9374dcfa0e', username: 'browser-active',
    fileName: 'Daily Stock.XLS', importedAt: '2026-11-29T00:00:00Z', baseRevision: '0', inventoryRevision: '1',
    fileChecksum: 'a'.repeat(64), counts: { totalCompanies: 1, totalProducts: 0, totalClosingStock: 0 },
  };
  await page.route(confirmUrl, (route) => {
    confirms++;
    return route.fulfill({ json: { data: result } });
  });
  await page.route('**/api/v1/sync/version', (route) => route.fulfill({ json: { data: { inventoryRevision: '1', customerRevision: '0' } } }));
  await page.route('**/api/v1/inventory/snapshot', (route) => {
    snapshots++;
    return fail ? route.fulfill({ status: 503 }) : route.fulfill({ json: { data: {
      inventoryRevision: '1', snapshotAt: result.importedAt, companies: [], products: [],
    } } });
  });
  await approve(page);
  await expect(page.getByRole('heading', { name: 'Import applied' })).toBeVisible();
  await expect(page.getByText('The import succeeded. The local inventory cache could not be updated.')).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Retry inventory sync' }).click();
  await expect(page.getByText('Inventory cache is up to date.')).toBeVisible();
  expect(confirms).toBe(1);
  expect(snapshots).toBe(2);
});

test('loads history in pages and requests a detail only when expanded', async ({ page }) => {
  const result = {
    id: 'c1177f51-2082-4e1a-88bc-eb9374dcfa0e', username: 'browser-active',
    fileName: 'History.XLS', importedAt: '2026-11-29T00:00:00Z', baseRevision: '0', inventoryRevision: '1',
    fileChecksum: 'a'.repeat(64), counts: { totalCompanies: 1, totalProducts: 1, totalClosingStock: 3 },
  };
  const pages: number[] = [];
  let details = 0;
  await page.route('**/api/v1/stock-imports?**', (route) => {
    const page = Number(new URL(route.request().url()).searchParams.get('page'));
    pages.push(page);
    return route.fulfill({ json: { data: page === 1 ? [result] : [], pagination: { page, limit: 20, hasMore: page === 1 } } });
  });
  await page.route(`**/api/v1/stock-imports/${result.id}`, (route) => {
    details++;
    return route.fulfill({ json: { data: result } });
  });
  await signIn(page);
  expect(pages).toEqual([]);
  await page.getByRole('button', { name: 'View import history' }).click();
  await expect(page.getByText('History.XLS')).toBeVisible();
  expect(details).toBe(0);
  await page.getByRole('button', { name: 'View import details' }).click();
  await expect(page.getByText('SHA-256', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Next imports' }).click();
  await expect(page.getByText('No imports on this page.')).toBeVisible();
  expect(pages).toEqual([1, 2]);
  expect(details).toBe(1);
});

test('confirms a real workbook and refreshes only inventory with a valid replacement', async ({ page }) => {
  test.skip(process.env.MARUTI_LIVE_IMPORT !== '1', 'Run with a separate fixture to preserve baseline revisions.');
  await signIn(page);
  const file = workbook();
  console.log(`Synthetic BIFF workbook: ${file.length} bytes`);
  const readBusiness = () => page.evaluate(async () => {
    const module = '/src/lib/api/client.ts';
    const { api } = await import(module);
    const [orders, dashboard] = await Promise.all([api.get('/orders'), api.get('/dashboard/summary')]);
    return [orders.data, dashboard.data];
  });
  const businessBefore = await readBusiness();
  const requests: string[] = [];
  const uploadSizes: number[] = [];
  page.on('response', (response) => {
    const length = response.headers()['x-fixture-request-length'];
    if (length) uploadSizes.push(Number(length));
  });
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/v1/')) requests.push(`${request.method()} ${path}`);
  });
  const cache = () => page.evaluate(async () => {
    const module = '/tests/sync-browser.ts';
    const { inspect } = await import(module) as typeof import('./sync-browser');
    return inspect();
  });
  const before = await cache();
  await choose(page, file);
  await previewButton(page).click();
  await expect(page.getByRole('heading', { name: 'Inventory preview' })).toBeVisible();
  expect((await cache()).products).toEqual(before.products);
  await approve(page);
  await expect(page.getByRole('heading', { name: 'Import applied' })).toBeVisible();
  await expect(page.getByText('Inventory cache is up to date.')).toBeVisible();
  const after = await cache();
  const retained = after.products.find(({ name }) => name === 'Zero Stock');
  expect(retained).toEqual(before.products.find(({ name }) => name === 'Zero Stock'));
  expect(after.products.find(({ name }) => name === 'Available Stock')).toMatchObject({ stockQuantity: 3, mrp: '8.25' });
  expect(after.products.some(({ name }) => name === 'New Product')).toBe(true);
  expect(after.customers).toEqual(before.customers);
  expect(requests).toEqual([
    `POST ${suffix}/preview`, `POST ${suffix}/confirm`, 'GET /api/v1/sync/version', 'GET /api/v1/inventory/snapshot',
  ]);
  await page.getByRole('button', { name: 'View import history' }).click();
  await page.getByRole('button', { name: 'View import details' }).click();
  await expect(page.getByText('SHA-256', { exact: false })).toBeVisible();
  expect(requests.filter((entry) => entry.startsWith(`GET ${suffix}`))).toHaveLength(2);
  expect(await readBusiness()).toEqual(businessBefore);
  expect(uploadSizes).toHaveLength(2);
  expect(uploadSizes.every((size) => size > file.length && size < 4_500_000)).toBe(true);
  console.log(`Multipart body sizes: preview ${uploadSizes[0]} bytes, confirmation ${uploadSizes[1]} bytes`);
});
