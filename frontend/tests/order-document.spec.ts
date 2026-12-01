import type { Page } from '@playwright/test';
import { expect, test, waitForDataSync } from './browser-test';

async function signIn(page: Page, path: string) {
  await page.goto(path);
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

const documentRegion = (page: Page) => page.getByRole('article', { name: 'Printable order document' });
const printButton = (page: Page) => page.getByRole('button', { name: 'Print', exact: true });

test('loads a real historical document once, prints without requests, and handles offline preview', async ({ page, context }, info) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await signIn(page, '/orders');
  await expect(page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true })).toBeVisible();
  await expect(page.locator('.cache-sync')).toHaveCount(0);
  await waitForDataSync(page);
  const paths: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/')) paths.push(new URL(request.url()).pathname);
  });
  await page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true }).click();
  await page.getByRole('link', { name: 'View order document', exact: true }).click();
  const doc = documentRegion(page);
  await expect(doc.getByRole('heading', { name: 'Maruti Medilife' })).toBeVisible();
  await expect(doc).toContainText('ORD-FIXTURE-PENDING');
  await expect(doc).toContainText('Fixture address');
  await expect(doc).toContainText('Historical stock item');
  await expect(doc).toContainText('5 tablets');
  await expect(doc).toContainText('₹7.50');
  await expect(doc).toContainText('₹15.00');
  await expect(doc).toContainText('Pending Billing');
  await expect(doc).toContainText('Not a tax invoice.');
  await expect(printButton(page)).toBeEnabled();
  await page.screenshot({ path: info.outputPath('order-document-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: info.outputPath('order-document-desktop.png') });
  await page.evaluate(() => {
    window.print = () => { document.body.dataset.printInvoked = 'true'; };
  });
  await printButton(page).click();
  await expect(page.locator('body')).toHaveAttribute('data-print-invoked', 'true');
  expect(paths).toHaveLength(2);
  expect(paths[0]).toMatch(/\/orders\/[0-9a-f-]{36}$/);
  expect(paths[1]).toMatch(/\/invoice$/);
  await context.setOffline(true);
  await expect(page.getByText('This preview may be outdated.', { exact: false })).toBeVisible();
  await expect(printButton(page)).toBeDisabled();
  await page.emulateMedia({ media: 'print' });
  await expect(doc).toBeHidden();
});

test('uses server revision, status, and reconciliation after billing and cancellation', async ({ page }) => {
  await signIn(page, '/billing');
  await page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true }).click();
  await page.getByRole('link', { name: 'View order document', exact: true }).click();
  await expect(documentRegion(page)).toContainText('Pending Billing');
  await page.getByRole('link', { name: 'Back to order details' }).click();
  await page.getByRole('button', { name: 'Mark as billed' }).click();
  await page.getByLabel('External PharmaCare bill number').fill('PLAN-23');
  await page.getByRole('button', { name: 'Confirm billed status' }).click();
  await expect(page.getByText('Order marked as billed.')).toBeVisible();
  const response = page.waitForResponse((result) => result.url().endsWith('/invoice'));
  await page.getByRole('link', { name: 'View order document', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(documentRegion(page)).toContainText('Billed');
  await expect(documentRegion(page)).toContainText('PLAN-23');
  await page.getByRole('link', { name: 'Back to order details' }).click();
  await page.getByRole('button', { name: 'Order actions', exact: true }).click();
  await page.getByRole('button', { name: 'Reopen for billing' }).click();
  await page.getByRole('button', { name: 'Confirm reopening' }).click();
  await expect(page.getByText('Order reopened for billing.')).toBeVisible();
  await page.getByRole('navigation', { name: 'Desktop navigation' }).getByRole('link', { name: 'Orders' }).click();
  await page.getByRole('link', { name: 'ORD-FIXTURE-CANCELLED', exact: true }).click();
  await page.getByRole('link', { name: 'View order document', exact: true }).click();
  await expect(documentRegion(page)).toContainText('CANCELLED — This order is no longer active.');
  // The earlier billing regression may acknowledge this fixture's flag.
  await expect(documentRegion(page)).toContainText('PH-FIXTURE');
});

test('guards invalid IDs, handles a missing order and never prints an incomplete response', async ({ page }) => {
  await signIn(page, '/orders/invalid/invoice');
  await expect(page.getByText('Invalid order ID.')).toBeVisible();
  await expect(printButton(page)).toBeDisabled();
  await page.goto('/orders/dda6123e-b0db-45bb-b5bb-2c46dbf04785/invoice');
  await expect(page.getByText('Order not found.')).toBeVisible();
  await expect(printButton(page)).toBeDisabled();
  await page.route('**/api/v1/orders/*/invoice', (route) => route.fulfill({ json: { data: { orderNumber: 'Incomplete' } } }));
  await page.getByRole('button', { name: 'Retry document' }).click();
  await expect(page.getByText('Could not retrieve a complete order document.')).toBeVisible();
  await expect(documentRegion(page)).toHaveCount(0);
});

test('prints a multi-page A4 PDF while hiding application controls', async ({ page }, info) => {
  const id = 'dda6123e-b0db-45bb-b5bb-2c46dbf04785';
  const items = Array.from({ length: 120 }, (_, index) => ({
    productName: `Historical product ${String(index + 1).padStart(3, '0')} with an extended medicine name for wrapping`,
    companyName: 'Historical company', packing: 'Box 10', quantity: 2, mrp: '7.50', lineTotal: '15.00',
  }));
  await page.route(`**/api/v1/orders/${id}/invoice`, (route) => route.fulfill({ json: { data: {
    businessName: 'Maruti Medilife', documentType: 'ORDER_DOCUMENT', officialTaxInvoice: false,
    orderNumber: 'ORDER-MULTI-PAGE', orderDate: '2026-11-28T20:10:00Z', status: 'BILLED',
    customer: { name: 'A long historical customer name '.repeat(4), address: 'Line 1\nLine 2', contactPerson: null,
      mobile: null, city: 'Surat', gstin: null },
    items, totalQuantity: '240', totalAmount: '1800.00', externalBillNumber: 'PH-HISTORY',
    billingReconciliationRequired: true, orderRevision: 5,
  } } }));
  await page.setViewportSize({ width: 320, height: 850 });
  await signIn(page, `/orders/${id}/invoice`);
  await expect(printButton(page)).toBeEnabled();
  const doc = documentRegion(page);
  await expect(doc.getByText('29/11/2026')).toBeVisible();
  await expect(doc.getByText('External billing reconciliation required in PharmaCare.')).toBeVisible();
  await expect(doc.getByText('₹1,800.00')).toBeVisible();
  await expect(doc.getByText('GSTIN')).toHaveCount(0);
  await expect(doc.getByText('Surat')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('banner').first()).toBeHidden();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(printButton(page)).toBeHidden();
  await expect(doc).toBeVisible();
  const pdf = await page.pdf({ path: info.outputPath('order-document-a4.pdf'), preferCSSPageSize: true });
  const content = pdf.toString('latin1');
  expect((content.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
});
