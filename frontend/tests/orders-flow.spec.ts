import type { Page } from '@playwright/test';
import { expect, test } from './browser-test';

async function openDraft(page: Page) {
  await page.goto('/orders/new');
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
  const selector = page.getByRole('combobox', { name: 'Select customer' });
  const id = await selector.getByRole('option', { name: 'Fixture Customer' }).getAttribute('value');
  await selector.selectOption(id!);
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
  await page.getByRole('button', { name: 'Add Available Stock' }).click();
  await page.getByRole('button', { name: 'Add Available Stock' }).click();
  const quantity = page.getByLabel('Quantity for Available Stock');
  await expect(quantity).toHaveValue('2');
  await expect(page.getByText('Total amount')).toContainText('₹15.00');
  await quantity.fill('6');
  await expect(page.getByRole('button', { name: 'Confirm order' })).toBeDisabled();
  await quantity.fill('1.2');
  await expect(page.getByText('Enter a positive whole quantity.')).toBeVisible();
  await quantity.fill('3');
  await expect(page.getByText('Total amount')).toContainText('₹22.50');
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
  await page.getByRole('button', { name: 'Add Available Stock' }).click();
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
  await expect(page.getByLabel('Quantity for Available Stock')).toBeDisabled();
  await page.getByRole('button', { name: 'Check connection' }).click();
  await page.getByRole('button', { name: 'Retry original submission' }).click();
  await expect(page.getByText('Customer is inactive.', { exact: true })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0]).toBe(requests[1]);
});

test('creates, edits and cancels against the isolated backend with authoritative stock deltas', async ({ page }, info) => {
  test.skip(process.env.MARUTI_LIVE_ORDERS !== '1', 'Run in a separate fixture to preserve baseline revisions for sync tests.');
  await openDraft(page);
  await page.getByRole('button', { name: 'Add Available Stock' }).click();
  await page.getByLabel('Quantity for Available Stock').fill('2');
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
  await expect(page.getByRole('heading', { name: /^Order ORD-/ })).toBeVisible();
  await expect(page.getByText('Pending Billing', { exact: true })).toBeVisible();
  await expect(page.getByText('Confirmed total')).toContainText('₹15.00');
  await expect.poll(stock).toBe(3);
  await page.getByRole('link', { name: 'Edit order' }).click();
  await page.getByLabel('Quantity for Available Stock').fill('3');
  await page.screenshot({ path: info.outputPath('order-edit.png') });
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Confirmed total')).toContainText('₹22.50');
  await expect.poll(stock).toBe(2);
  await page.getByRole('button', { name: 'Cancel order', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit order' })).toHaveCount(0);
  await expect.poll(stock).toBe(5);
  expect(mutations).toEqual(['POST', 'PATCH', 'POST']);
});

test('shows historical billed data and sends only an explicit audited restoration decision', async ({ page }) => {
  const id = 'c1177f51-2082-4e1a-88bc-eb9374dcfa0e';
  const productId = '12ba8282-2789-4479-9a16-08b31a6e637b';
  const order = {
    id, orderNumber: 'ORD-HISTORICAL', status: 'BILLED', createdAt: '2026-11-29T08:00:00Z',
    customerSnapshot: { name: 'Historical customer', city: 'Surat' }, externalBillNumber: 'PH-17',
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
