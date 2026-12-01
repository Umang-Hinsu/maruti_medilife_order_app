import type { Page } from '@playwright/test';
import { expect, test } from './browser-test';

async function signIn(page: Page, path: string) {
  await page.goto(path);
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('wraps legacy order numbers and preserves UUID links for both number formats', async ({ page }) => {
  const legacy = 'ORD-29ADE07F85CF42F9A8D8CC687DFB332B';
  const numbers = [legacy, 'ORD-1000000'];
  const ids: string[] = [];
  await page.route(/\/api\/v1\/orders\?/, async (route) => {
    const response = await route.fetch();
    const result = await response.json();
    result.data.slice(0, numbers.length).forEach((order: { id: string; orderNumber: string }, index: number) => {
      ids[index] = order.id;
      order.orderNumber = numbers[index];
    });
    await route.fulfill({ response, json: result });
  });
  await signIn(page, '/orders');
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    for (const [index, number] of numbers.entries()) {
      const link = page.getByRole('link', { name: number, exact: true });
      await expect(link).toBeVisible();
      expect(await link.getAttribute('href')).toBe('/orders/' + ids[index]);
      const bounds = (await link.boundingBox())!;
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test('renders live history, combined filters and billing tabs across responsive widths', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/orders');
  await expect(page.getByRole('list', { name: 'Order list' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'ORD-FIXTURE-CANCELLED', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('history-mobile.png') });
  await page.setViewportSize({ width: 768, height: 850 });
  await expect(page.getByRole('list', { name: 'Order list' })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 850 });
  await expect(page.getByRole('table', { name: 'Orders' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('history-desktop.png') });
  const requests: URL[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/orders') requests.push(url);
  });
  const search = page.getByRole('searchbox', { name: 'Search orders' });
  await search.fill('ORD-F');
  await search.fill('ORD-FIXTURE');
  expect(requests).toHaveLength(0);
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0].searchParams.get('search')).toBe('ORD-FIXTURE');
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  const filters = page.getByRole('dialog', { name: 'Filter orders' });
  await filters.getByRole('combobox', { name: 'Customer' }).selectOption({ label: 'Fixture Customer' });
  await filters.getByLabel('From', { exact: true }).fill('2000-01-01');
  await filters.getByLabel('To', { exact: true }).fill('2099-01-01');
  expect(requests).toHaveLength(1);
  await filters.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true })).toBeVisible();
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1].searchParams.get('from')).toBe('2000-01-01T00:00:00.000+05:30');
  expect(requests[1].searchParams.get('to')).toBe('2099-01-01T23:59:59.999+05:30');
  expect(requests[1].searchParams.get('customerId')).toBeTruthy();
  await expect(page.getByText('Fixture Customer · From 2000-01-01 · Through 2099-01-01')).toBeVisible();
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await filters.getByRole('button', { name: 'Clear filters' }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByRole('navigation', { name: 'Order pages' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Status' }).selectOption('CANCELLED');
  await expect(page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Desktop navigation' }).getByRole('link', { name: 'Billing' }).click();
  await expect(page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('billing-desktop.png') });
  await page.getByRole('button', { name: 'Billed', exact: true }).click();
  await expect(page.getByRole('link', { name: 'ORD-FIXTURE-BILLED', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath('billing-mobile.png') });
});

async function readAuthoritative(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/lib/api/client.ts';
    const { api } = await import(path);
    const [version, inventory, dashboard] = await Promise.all([
      api.get('/inventory/version'), api.get('/inventory/snapshot'), api.get('/dashboard/summary'),
    ]);
    return { revision: version.data.data.inventoryRevision, products: inventory.data.data.products, counts: dashboard.data.data };
  });
}

test('marks and reopens a real order without stock changes and loads audit history on demand', async ({ page, context }, info) => {
  await signIn(page, '/billing');
  await expect(page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true })).toBeVisible();
  const before = await readAuthoritative(page);
  const requestPaths: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/')) requestPaths.push(new URL(request.url()).pathname);
  });
  await page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true }).click();
  await page.getByRole('button', { name: 'Mark as billed' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Mark ORD-FIXTURE-PENDING as billed' })).toBeVisible();
  await dialog.getByLabel('External PharmaCare bill number').fill('PH-21');
  await dialog.getByLabel('Billing notes').fill('Recorded externally');
  await page.screenshot({ path: info.outputPath('billing-confirm.png') });
  await dialog.getByRole('button', { name: 'Confirm billed status' }).click();
  await expect(page.getByText('Order marked as billed.')).toBeVisible();
  await expect(page.getByText('External bill PH-21', { exact: true })).toBeVisible();
  expect(requestPaths.filter((path) => path.endsWith('/status'))).toHaveLength(1);
  expect(requestPaths.filter((path) => path.includes('/inventory') || path.includes('/sync/'))).toEqual([]);
  expect(requestPaths.some((path) => path.endsWith('/status-history'))).toBe(false);
  const billed = await readAuthoritative(page);
  expect(billed.revision).toBe(before.revision);
  expect(billed.products).toEqual(before.products);
  expect(billed.counts).toEqual({ totalBills: 2, pendingBilling: 0, billed: 2 });
  await page.getByRole('button', { name: 'Order actions', exact: true }).click();
  await page.getByRole('button', { name: 'Status history', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Status history' });
  await expect(history.getByText(/PH-21/)).toBeVisible();
  await expect(history.getByText(/browser-active/)).toBeVisible();
  await history.getByRole('button', { name: 'Close', exact: true }).click();
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Order actions', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reopen for billing' })).toBeDisabled();
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Reopen for billing' }).click();
  await dialog.getByLabel('Reason').fill('Manual bill correction');
  await dialog.getByRole('button', { name: 'Confirm reopening' }).click();
  await expect(page.getByText('Order reopened for billing.')).toBeVisible();
  await page.getByRole('button', { name: 'Order actions', exact: true }).click();
  await page.getByRole('button', { name: 'Status history', exact: true }).click();
  await expect(history.getByText('Reason: Manual bill correction')).toBeVisible();
  await expect(history.getByText(/PH-21/)).toHaveCount(2);
  expect(await readAuthoritative(page)).toEqual(before);
});

test('acknowledges a cancelled order’s external reconciliation after explicit confirmation', async ({ page }) => {
  await signIn(page, '/billing');
  await page.getByRole('link', { name: 'Cancelled orders requiring reconciliation' }).click();
  await page.getByRole('link', { name: 'ORD-FIXTURE-CANCELLED', exact: true }).click();
  await expect(page.getByText('External billing reconciliation required in PharmaCare.')).toBeVisible();
  await page.getByRole('button', { name: 'Order actions', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reopen for billing' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancel order', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Edit order' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Acknowledge reconciliation' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reason').fill('Corrected in PharmaCare');
  await dialog.getByRole('button', { name: 'Confirm acknowledgement' }).click();
  await expect(page.getByText('External reconciliation acknowledged.')).toBeVisible();
  await expect(page.getByText('External billing reconciliation required in PharmaCare.')).toHaveCount(0);
  await expect(page.getByText('External bill PH-FIXTURE')).toBeVisible();
});

test('requests only the selected order page and corrects an empty page through Previous', async ({ page }) => {
  const requested: number[] = [];
  await page.route('**/api/v1/orders?**', (route) => {
    const index = Number(new URL(route.request().url()).searchParams.get('page'));
    requested.push(index);
    return route.fulfill({ json: {
      data: index === 1 ? [{
        id: 'c1177f51-2082-4e1a-88bc-eb9374dcfa0e', orderNumber: 'ORD-PAGED', status: 'PENDING_BILLING',
        createdAt: '2026-11-29T00:00:00Z', totalAmount: '42.00', customerSnapshot: { name: 'Paged customer' },
      }] : [],
      pagination: { page: index, limit: 25, hasMore: index === 1 },
    } });
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await signIn(page, '/orders');
  await expect(page.getByRole('link', { name: 'ORD-PAGED', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText('No orders on this page.')).toBeVisible();
  await page.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(page.getByRole('link', { name: 'ORD-PAGED', exact: true })).toBeVisible();
  expect(requested).toEqual([1, 2]);
});

test('opens a whole mobile card and shows historical details without per-row requests', async ({ page }, info) => {
  await page.route('**/product-images/images/zero.png', (route) => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.route(/\/api\/v1\/orders\/[a-f0-9-]{36}$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.customerSnapshot.name += ' ' + 'Historical'.repeat(10);
    body.data.items[0].productNameSnapshot += ' ' + 'Medicine'.repeat(10);
    await route.fulfill({ response, json: body });
  });
  const paths: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/')) paths.push(new URL(request.url()).pathname);
  });
  await signIn(page, '/orders?status=PENDING_BILLING');
  await page.setViewportSize({ width: 320, height: 850 });
  const card = page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true });
  await expect(card.getByText('Fixture Customer')).toBeVisible();
  await expect(card.getByText('₹15.00')).toBeVisible();
  await expect(card.getByText('Pending Billing')).toBeVisible();
  expect(paths.filter((path) => path.startsWith('/api/v1/orders'))).toEqual(['/api/v1/orders']);
  expect(await card.getByRole('link').count()).toBe(0);
  await card.getByText('Fixture Customer').click();
  await expect(page).toHaveURL(/\/orders\/[a-f0-9-]{36}$/);
  const customer = page.getByRole('region', { name: 'Customer and order summary' });
  await expect(customer).toContainText('Fixture Customer Historical');
  await expect(customer).toContainText('Fixture address');
  const products = page.getByRole('list', { name: 'Order items' });
  await expect(products).toContainText('Historical stock item');
  await expect(products).toContainText('Historical company');
  await expect(products).toContainText('5 tablets');
  await expect(products).toContainText('MRP ₹7.50');
  const totals = page.getByRole('region', { name: 'Order totals' });
  await expect(totals).toContainText('Distinct products');
  await expect(totals).toContainText('₹15.00');
  await expect(totals.getByRole('button', { name: 'Mark as billed' })).toBeEnabled();
  await expect(totals.getByRole('link', { name: 'View order document' })).toBeVisible();
  const image = products.getByRole('button', { name: /View image for Historical stock item/ });
  await expect(image).toBeVisible();
  await image.click();
  await expect(page.getByRole('dialog', { name: /Product image for Historical stock item/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(image).toBeFocused();

  for (const width of [320, 360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const menu = page.getByRole('button', { name: 'Order actions', exact: true });
    await menu.focus();
    await page.keyboard.press('Enter');
    const edit = page.getByRole('link', { name: 'Edit order' });
    await expect(edit).toBeVisible();
    const bounds = (await edit.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Tab');
    await expect(edit).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(edit).toBeHidden();
    if (width === 390 || width === 1440) await page.screenshot({ path: info.outputPath(`order-detail-${width}.png`) });
  }
  expect(paths.filter((path) => /\/products\/[^/]+|status-history|\/invoice$/.test(path))).toEqual([]);
  expect(paths.filter((path) => /^\/api\/v1\/orders\//.test(path))).toHaveLength(1);
  await page.getByRole('link', { name: 'Back to order list' }).click();
  await expect(page).toHaveURL(/\/orders\?status=PENDING_BILLING$/);
});

test('distinguishes no orders, no matching orders, and empty billing tabs', async ({ page }) => {
  await page.route('**/api/v1/orders?**', (route) => route.fulfill({ json: {
    data: [], pagination: { page: 1, limit: 25, hasMore: false },
  } }));
  await signIn(page, '/orders');
  await expect(page.getByText('No orders found.', { exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search orders' }).fill('Missing party');
  await expect(page.getByText('No matching orders.', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Desktop navigation' }).getByRole('link', { name: 'Billing' }).click();
  await expect(page.getByText('No pending billing orders.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Billed' }).click();
  await expect(page.getByText('No billed orders.', { exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Order pages' })).toHaveCount(0);
});

test('prevents duplicate billing submissions and preserves pending status after a rejection', async ({ page }) => {
  await signIn(page, '/billing');
  await page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true }).click();
  let patches = 0;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/v1/orders/*/status', async (route) => {
    patches++;
    await wait;
    await route.fulfill({ status: 409, json: { error: { code: 'INVALID_STATUS_TRANSITION', message: 'Billing status could not be changed.' } } });
  });
  const mark = page.getByRole('button', { name: 'Mark as billed' });
  await mark.click();
  const dialog = page.getByRole('dialog', { name: 'Mark ORD-FIXTURE-PENDING as billed' });
  await expect(dialog.getByText('Fixture Customer')).toBeVisible();
  await expect(dialog.getByText(/manually in PharmaCare/)).toBeVisible();
  await dialog.locator('form').evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit(); });
  try {
    await expect(mark).toBeDisabled();
    await expect(page.getByText('Saving order change…')).toBeVisible();
    await expect.poll(() => patches).toBe(1);
  } finally {
    release();
  }
  await expect(page.getByText('Billing status could not be changed.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Customer and order summary' }).getByText('Pending Billing')).toBeVisible();
  await expect(mark).toBeEnabled();
  expect(patches).toBe(1);
});
