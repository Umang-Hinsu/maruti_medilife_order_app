import type { Page } from '@playwright/test';
import { expect, test } from './browser-test';

async function signIn(page: Page, path: string) {
  await page.goto(path);
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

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
  await page.getByRole('searchbox', { name: 'Search orders' }).fill('ORD-FIXTURE');
  await page.getByRole('combobox', { name: 'Customer' }).selectOption({ label: 'Fixture Customer \u00b7 Fixture address' });
  await page.getByLabel('From', { exact: true }).fill('2000-01-01');
  await page.getByLabel('To', { exact: true }).fill('2099-01-01');
  expect(requests).toHaveLength(0);
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true })).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0].searchParams.get('from')).toBe('2000-01-01T00:00:00.000+05:30');
  expect(requests[0].searchParams.get('to')).toBe('2099-01-01T23:59:59.999+05:30');
  expect(requests[0].searchParams.get('customerId')).toBeTruthy();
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
  await page.getByRole('link', { name: 'Mark as billed' }).click();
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
  await page.getByRole('button', { name: 'Show status history' }).click();
  const history = page.getByRole('region', { name: 'Order status history' });
  await expect(history.getByText(/PH-21/)).toBeVisible();
  await expect(history.getByText(/browser-active/)).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByRole('button', { name: 'Reopen for billing' })).toBeDisabled();
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Reopen for billing' }).click();
  await dialog.getByLabel('Reason').fill('Manual bill correction');
  await dialog.getByRole('button', { name: 'Confirm reopening' }).click();
  await expect(page.getByText('Order reopened for billing.')).toBeVisible();
  await expect(history.getByText('Reason: Manual bill correction')).toBeVisible();
  await expect(history.getByText(/PH-21/)).toHaveCount(2);
  expect(await readAuthoritative(page)).toEqual(before);
});

test('acknowledges a cancelled order’s external reconciliation after explicit confirmation', async ({ page }) => {
  await signIn(page, '/orders?status=CANCELLED');
  await page.getByRole('link', { name: 'ORD-FIXTURE-CANCELLED', exact: true }).click();
  await expect(page.getByText('External billing reconciliation required in PharmaCare.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reopen for billing' })).toHaveCount(0);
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
