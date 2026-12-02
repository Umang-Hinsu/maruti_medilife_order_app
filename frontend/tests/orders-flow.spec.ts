import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, test } from './browser-test';

async function openDraft(page: Page, choose = true) {
  await page.goto('/orders/new');
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
  if (!choose) return;
  await page.getByRole('combobox', { name: 'Search customers' }).fill('fixture');
  const results = page.getByRole('listbox', { name: 'Matching customers' });
  await results.getByRole('option', { name: /Fixture Customer/ }).click();
  await expect(page.getByRole('button', { name: 'Change customer' })).toBeVisible();
}

test('searches and changes active customers locally by party name', async ({ page }) => {
  const firstId = randomUUID();
  const secondId = randomUUID();
  await page.route('**/api/v1/customers/snapshot', (route) => route.fulfill({ json: { data: {
    customerRevision: '0', snapshotAt: new Date().toISOString(), customers: [
      { id: firstId, name: 'River Pharmacy', address: 'First address', active: true, updatedAt: new Date().toISOString() },
      { id: secondId, name: 'River Pharmacy East', address: null, active: true, updatedAt: new Date().toISOString() },
      ...Array.from({ length: 5 }, (_, index) => ({
        id: randomUUID(), name: `River Pharmacy Branch ${index + 1}`, address: null, active: true,
        updatedAt: new Date().toISOString(),
      })),
    ],
  } } }));
  await openDraft(page, false);
  const search = page.getByRole('combobox', { name: 'Search customers' });
  const results = page.getByRole('listbox', { name: 'Matching customers' });
  await search.focus();
  await expect(results).toHaveCount(0);
  await search.fill('iVeR pHa');
  await expect(results.getByRole('option')).toHaveCount(7);
  const calls: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/v1/')) calls.push(request.url()); });
  await search.fill('   ');
  await expect(results).toHaveCount(0);
  await search.fill('iVeR pHa');
  expect(await results.evaluate((list) => ({
    visibleRows: list.clientHeight / list.firstElementChild!.getBoundingClientRect().height,
    scrollable: list.scrollHeight > list.clientHeight,
  }))).toEqual({ visibleRows: 5, scrollable: true });
  await search.press('ArrowUp');
  await expect(results.getByRole('option', { selected: true })).toHaveText('River Pharmacy East');
  await expect.poll(() => results.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
  await search.press('Escape');
  await expect(results).toHaveCount(0);
  await expect(search).toHaveValue('iVeR pHa');
  await search.click();
  await expect(results).toBeVisible();
  await page.getByRole('heading', { name: 'New order' }).click();
  await expect(results).toHaveCount(0);
  await search.fill('River Pharmacy East');
  await expect(results.getByRole('option')).toHaveCount(1);
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(results).toHaveCount(0);
  const change = page.getByRole('button', { name: 'Change customer' });
  await expect(change).toBeFocused();
  await expect(page.locator('.customer-picker-selected small')).toHaveCount(0);
  await change.click();
  await expect(search).toBeFocused();
  await expect(results).toHaveCount(0);
  await search.fill('Inactive Customer');
  await expect(page.getByText('No customers found', { exact: true })).toBeVisible();
  await search.fill('River Pharmacy');
  await results.getByRole('option', { name: /River Pharmacy First address/ }).click();
  await expect(page.getByText('First address', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add customer', exact: true })).toHaveCount(0);
  expect(calls).toEqual([]);
  await addAvailableStock(page);
  await page.route('**/api/v1/orders', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ customerId: firstId });
    return route.fulfill({ status: 400, json: { error: { code: 'TEST_ONLY', message: 'Fixture stopped the order.' } } });
  });
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.getByText('Fixture stopped the order.', { exact: true })).toBeVisible();
});

test.describe('mobile customer selection', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 850 } });

  test('selects a customer by touch and keeps the selection while building the order', async ({ page }) => {
    await openDraft(page, false);
    const search = page.getByRole('combobox', { name: 'Search customers' });
    await search.tap();
    await search.fill('xture');
    await page.getByRole('option', { name: /Fixture Customer/ }).tap();
    await expect(page.getByRole('listbox', { name: 'Matching customers' })).toHaveCount(0);
    await page.getByLabel('Search products').fill('AILABLE');
    await page.getByRole('combobox', { name: 'Company' }).selectOption({ label: 'Fixture Pharma' });
    await addAvailableStock(page);
    await expect(page.locator('.customer-picker-selected')).toContainText('Fixture Customer');
  });
});

async function addAvailableStock(page: Page, quantity = '1') {
  await page.getByRole('button', { name: 'Add Available Stock' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add product quantity' });
  await dialog.getByLabel('Quantity', { exact: true }).fill(quantity);
  await dialog.getByRole('button', { name: 'Add to order' }).click();
}

async function editAvailableStock(page: Page, quantity: string) {
  await page.getByRole('button', { name: 'Edit quantity for Available Stock' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit product quantity' });
  await dialog.getByLabel('Quantity', { exact: true }).fill(quantity);
  await dialog.getByRole('button', { name: 'Update quantity' }).click();
}

test('builds an order using local data with exact totals and protects the unsaved form', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await openDraft(page);
  await expect(page.getByRole('button', { name: 'Add Zero Stock' })).toBeDisabled();
  const calls: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/v1/')) calls.push(request.url()); });
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeDisabled();
  await page.getByLabel('Search products').fill('AILABLE');
  await expect(page.getByRole('button', { name: 'Add Zero Stock' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Company', exact: true }).selectOption({ label: 'Fixture Pharma' });
  const add = page.getByRole('button', { name: 'Add Available Stock' });
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Add product quantity' });
  const quantity = dialog.getByLabel('Quantity', { exact: true });
  await expect(quantity).toBeFocused();
  await expect(quantity).toHaveAttribute('inputmode', 'numeric');
  await expect(quantity).toHaveValue('1');
  await expect(dialog.getByRole('button', { name: 'Decrease quantity' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(add).toBeFocused();
  await expect(page.getByText('No products added yet.')).toBeVisible();
  await page.getByLabel('Order notes').fill('Keep delivery notes');
  await addAvailableStock(page, '2');
  await expect(page.getByText('Total amount')).toContainText('₹15.00');
  await add.click();
  await expect(dialog.getByText('Remaining to add').locator('..')).toContainText('3');
  for (const invalid of ['', '0', '-1', '1.2', 'abc', '1e0', '+1', ' 1', '01', '4', '9007199254740993']) {
    await quantity.fill(invalid);
    await expect(dialog.getByRole('button', { name: 'Add to order' })).toBeDisabled();
    await expect(dialog.getByRole('alert')).toBeVisible();
  }
  await quantity.fill('3');
  await expect(dialog.getByRole('button', { name: 'Increase quantity' })).toBeDisabled();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 450 : 850 });
    const bounds = (await dialog.boundingBox())!;
    expect(bounds.x).toBeGreaterThan(0);
    expect(bounds.x + bounds.width).toBeLessThan(width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    if (width === 320 || width === 1440) await page.screenshot({ path: info.outputPath(`quantity-${width}.png`) });
  }
  await dialog.getByRole('button', { name: 'Add to order' }).click();
  await expect(add).toBeDisabled();
  await expect(page.getByRole('list', { name: 'Selected products' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByText('Total quantity')).toContainText('5');
  await expect(page.getByText('Total amount')).toContainText('₹37.50');
  await page.getByRole('button', { name: 'Edit quantity for Available Stock' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit product quantity' });
  await edit.getByLabel('Quantity', { exact: true }).fill('0');
  await expect(edit.getByRole('button', { name: 'Update quantity' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Total quantity')).toContainText('5');
  await editAvailableStock(page, '3');
  await expect(page.getByText('Total amount')).toContainText('₹22.50');
  await expect(page.getByLabel('Order notes')).toHaveValue('Keep delivery notes');
  await expect(page.getByRole('button', { name: 'Change customer' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 850 });
  await page.screenshot({ path: info.outputPath('order-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: info.outputPath('order-desktop.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('navigation', { name: 'Desktop navigation' }).getByRole('link', { name: 'Products' }).click();
  await expect(page).toHaveURL(/\/orders\/new$/);
  await page.getByRole('button', { name: 'Remove Available Stock' }).click();
  await expect(page.getByText('No products added yet.')).toBeVisible();
  expect(calls).toEqual([]);
});

test('retries the identical payload after an uncertain order request and prevents offline submission', async ({ page, context }) => {
  await openDraft(page);
  await addAvailableStock(page);
  await page.getByLabel('Order notes').fill('Keep this note');
  const requests: string[] = [];
  await page.route('**/api/v1/orders', async (route) => {
    requests.push(route.request().postData()!);
    if (requests.length === 1) return route.abort('timedout');
    return route.fulfill({ status: 409, json: { error: {
      code: 'CUSTOMER_INACTIVE', message: 'Customer is inactive.',
    } } });
  });
  await context.setOffline(true);
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeDisabled();
  expect(requests).toEqual([]);
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.getByText('The server outcome is unknown.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit quantity for Available Stock' })).toBeDisabled();
  await expect(page.getByLabel('Order notes')).toHaveValue('Keep this note');
  await page.getByRole('button', { name: 'Check connection' }).click();
  await page.getByRole('button', { name: 'Retry original submission' }).click();
  await expect(page.getByText('Customer is inactive.', { exact: true })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0]).toBe(requests[1]);
});

test('refreshes after a stock conflict and preserves the draft for correction', async ({ page }) => {
  let revision = '0';
  await page.route('**/api/v1/sync/version', (route) => route.fulfill({ json: {
    data: { inventoryRevision: revision, customerRevision: '0' },
  } }));
  await page.route('**/api/v1/inventory/snapshot', async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    if (revision === '1') {
      snapshot.data.inventoryRevision = revision;
      snapshot.data.products.find((product: { name: string }) => product.name === 'Available Stock').stockQuantity = 2;
    }
    await route.fulfill({ json: snapshot });
  });
  await openDraft(page);
  await addAvailableStock(page, '4');
  await page.getByLabel('Order notes').fill('Preserved notes');
  let attempts = 0;
  await page.route('**/api/v1/orders', (route) => {
    const body = route.request().postDataJSON();
    expect(body.items[0].quantity).toBe(++attempts === 1 ? 4 : 2);
    expect(body.notes).toBe('Preserved notes');
    if (attempts === 2) return route.fulfill({ status: 400, json: { error: { code: 'TEST_ONLY', message: 'Corrected draft received.' } } });
    revision = '1';
    return route.fulfill({ status: 409, json: { error: {
      code: 'INSUFFICIENT_STOCK', message: 'Available stock is lower than the requested deduction.',
      details: { productId: body.items[0].productId, availableQuantity: 2, requestedDeduction: 4 },
    } } });
  });
  const calls: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/v1/')) calls.push(new URL(request.url()).pathname); });
  const confirm = page.getByRole('button', { name: 'Confirm order' });
  await confirm.click();
  await expect(page.getByText('The increase exceeds available stock.')).toBeVisible();
  await expect(page.getByText('Available stock is lower than the requested deduction.', { exact: false })).toBeVisible();
  await expect(page.getByText('Quantity 4 · Available stock 2', { exact: true })).toBeVisible();
  await expect(confirm).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Change customer' })).toBeVisible();
  await expect(page.getByLabel('Order notes')).toHaveValue('Preserved notes');
  await editAvailableStock(page, '2');
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText('Corrected draft received.')).toBeVisible();
  expect(calls).toEqual(['/api/v1/orders', '/api/v1/sync/version', '/api/v1/inventory/snapshot', '/api/v1/orders']);
});

test('keeps draft quantities when a synchronized product changes price or becomes inactive', async ({ page }) => {
  let revision = '0';
  await page.route('**/api/v1/sync/version', (route) => route.fulfill({ json: {
    data: { inventoryRevision: revision, customerRevision: '0' },
  } }));
  await page.route('**/api/v1/inventory/snapshot', async (route) => {
    const snapshot = await (await route.fetch()).json();
    snapshot.data.inventoryRevision = revision;
    const product = snapshot.data.products.find((row: { name: string }) => row.name === 'Available Stock');
    if (revision === '1') product.mrp = '8.25';
    if (revision === '2') snapshot.data.products = snapshot.data.products.filter((row: { id: string }) => row.id !== product.id);
    await route.fulfill({ json: snapshot });
  });
  await openDraft(page);
  await addAvailableStock(page, '2');
  const confirm = page.getByRole('button', { name: 'Confirm order' });
  const synchronize = (next: string) => {
    revision = next;
    return page.evaluate(async () => {
      const module = '/src/lib/sync/service.ts';
      const { refreshCaches } = await import(module) as typeof import('../src/lib/sync/service');
      await refreshCaches();
    });
  };
  await page.getByRole('button', { name: 'Add Available Stock' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add product quantity' });
  await dialog.getByLabel('Quantity', { exact: true }).fill('2');
  await synchronize('1');
  await expect(dialog.getByLabel('Quantity', { exact: true })).toHaveValue('2');
  await expect(dialog.getByRole('alert')).toContainText('MRP changed');
  await expect(dialog.getByRole('button', { name: 'Add to order' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeDisabled();
  await expect(page.getByText('Total amount')).toContainText('15.00');
  await page.getByRole('button', { name: /Accept MRP/ }).click();
  await expect(page.getByText('Total amount')).toContainText('16.50');
  await expect(confirm).toBeEnabled();
  await synchronize('2');
  await expect(page.getByText('This product is no longer available.', { exact: true })).toBeVisible();
  await expect(page.getByText('Total quantity')).toContainText('2');
  await expect(confirm).toBeDisabled();
  await page.getByRole('button', { name: 'Remove Available Stock' }).click();
  await expect(page.getByText('No products added yet.')).toBeVisible();
});

test('creates, edits and cancels against the isolated backend with authoritative stock deltas', async ({ page }, info) => {
  test.skip(process.env.MARUTI_LIVE_ORDERS !== '1', 'Run in a separate fixture to preserve baseline revisions for sync tests.');
  await openDraft(page);
  await addAvailableStock(page, '2');
  const mutations: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/orders') && request.method() !== 'GET') mutations.push(request.method());
  });
  const stock = () => page.evaluate(async () => {
    const path = '/src/lib/sync/repository.ts';
    const { listCachedProducts } = await import(path);
    const result = await listCachedProducts({ prefix: 'Available' });
    return result.available ? result.data[0]?.stockQuantity as number : undefined;
  });
  await expect.poll(stock).toBe(5);
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.getByRole('heading', { name: 'Order ORD-000001', exact: true })).toBeVisible();
  await expect(page.getByText('Order ORD-000001 confirmed.', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Pending Billing', { exact: true })).toBeVisible();
  await expect(page.getByText('Confirmed total').locator('..')).toContainText('₹15.00');
  await expect.poll(stock).toBe(3);
  await page.getByRole('button', { name: 'Order actions', exact: true }).click();
  await page.getByRole('link', { name: 'Edit order' }).click();
  await expect(page.getByText('ORD-000001', { exact: true })).toBeVisible();
  await expect(page.locator('.order-historical-customer')).toContainText('Fixture Customer');
  await editAvailableStock(page, '3');
  await expect(page.locator('.order-historical-customer')).toContainText('Fixture Customer');
  await page.screenshot({ path: info.outputPath('order-edit.png') });
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Confirmed total').locator('..')).toContainText('₹22.50');
  await expect(page.getByRole('heading', { name: 'Order ORD-000001', exact: true })).toBeVisible();
  await expect.poll(stock).toBe(2);
  await page.getByRole('button', { name: 'Order actions', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel order', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Cancel order' })).toContainText('You cannot undo cancellation in the app.');
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Order ORD-000001', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit order' })).toHaveCount(0);
  await expect.poll(stock).toBe(5);
  expect(mutations).toEqual(['POST', 'PATCH', 'POST']);
  await page.getByRole('link', { name: 'View order document' }).click();
  await expect(page.getByRole('article', { name: 'Printable order document' })).toContainText('ORD-000001');
});

test('shows historical billed data and sends only an explicit audited restoration decision', async ({ page }) => {
  const id = 'c1177f51-2082-4e1a-88bc-eb9374dcfa0e';
  const productId = '12ba8282-2789-4479-9a16-08b31a6e637b';
  const order = {
    id, orderNumber: 'ORD-HISTORICAL', status: 'BILLED', createdAt: '2026-11-29T08:00:00Z',
    customerSnapshot: { name: 'Historical customer', address: 'Surat' }, externalBillNumber: 'PH-17',
    totalQuantity: '2', totalAmount: '21.00', revision: 4,
    items: [{ id: productId, productId, productNameSnapshot: 'Historical item', companyNameSnapshot: 'Original company',
      packingSnapshot: 'Box', quantity: 2, mrpSnapshot: '10.50', lineTotal: '21.00' }],
  };
  let cancelled = false;
  await page.route(`**/api/v1/orders/${id}`, (route) => route.fulfill({ json: { data: cancelled ? { ...order, status: 'CANCELLED', billingReconciliationRequired: true } : order } }));
  await page.route(`**/api/v1/orders/${id}/cancel`, (route) => route.fulfill({
    status: 409, json: { error: {
      code: 'STOCK_RECONCILIATION_REQUIRED', message: 'Review restoration.',
      details: { orderRevision: 4, stockImportGeneration: '8', products: [{ productId, quantity: 2, automaticRestoreQuantity: 0 }] },
    } },
  }));
  let reconciled = 0;
  await page.route(`**/api/v1/orders/${id}/reconcile`, async (route) => {
    reconciled++;
    cancelled = true;
    expect(route.request().postDataJSON()).toMatchObject({
      expectedOrderRevision: 4, expectedStockImportGeneration: '8', reason: 'Checked in PharmaCare',
      restorations: [{ productId, quantity: 0 }], action: { kind: 'cancel' },
    });
    await route.fulfill({ json: { data: {
      order: { ...order, status: 'CANCELLED', billingReconciliationRequired: true },
      previousInventoryRevision: '0', inventoryRevision: '0', affectedProducts: [],
    } } });
  });
  await page.goto(`/orders/${id}`);
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('External bill PH-17')).toBeVisible();
  await expect(page.getByText('Historical item')).toBeVisible();
  await page.getByRole('button', { name: 'Order actions', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel order', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(page.getByRole('heading', { name: 'Stock reconciliation required' })).toBeVisible();
  expect(reconciled).toBe(0);
  await page.getByLabel(/Historical item.*restore/).fill('0');
  await page.getByLabel('Reconciliation reason').fill('Checked in PharmaCare');
  await page.getByRole('button', { name: 'Confirm audited restoration' }).click();
  await expect(page.getByText('External billing reconciliation required in PharmaCare.')).toBeVisible();
  expect(reconciled).toBe(1);
});
