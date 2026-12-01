import type { Page } from '@playwright/test';
import { expect, test } from './browser-test';

const summary = '**/api/v1/dashboard/summary';
const values = (page: Page) => page.locator('.dashboard-statistics .statistic-value');

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('shows the real aggregate across both users and only three mobile statistics', async ({ page }, info) => {
  let calls = 0;
  const orderListRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/dashboard/summary')) {
      calls++;
      expect(url.search).toBe('');
    }
    if (url.pathname === '/api/v1/orders') orderListRequests.push(url.pathname);
  });
  const denied = await page.request.get('/api/v1/dashboard/summary');
  expect(denied.status()).toBe(401);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await expect(values(page)).toHaveText(['2', '1', '1']);
  await expect(page.getByRole('list', { name: 'Billing statistics' }).getByRole('listitem')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'Quick Actions' })).toBeHidden();
  await page.screenshot({ path: info.outputPath('dashboard-mobile.png') });

  for (const width of [320, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 850 });
    const cards = await page.locator('.statistic-card').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().y));
    expect(new Set(cards).size).toBe(width >= 1024 ? 1 : 3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (width === 1440) await page.screenshot({ path: info.outputPath('dashboard-desktop.png') });
  }
  await expect(page.getByRole('heading', { name: 'Quick Actions' })).toBeVisible();
  await expect(page.getByText('Recent orders')).toHaveCount(0);
  await page.getByRole('link', { name: /Pending Billing/ }).click();
  await expect(page).toHaveURL(/\/orders\?status=PENDING_BILLING$/);
  await expect.poll(() => orderListRequests).toEqual(['/api/v1/orders']);
  await page.goBack();
  await expect(values(page)).toHaveText(['2', '1', '1']);
  expect(calls).toBe(1);
  expect(orderListRequests).toEqual(['/api/v1/orders']);
});

test('shows skeletons, then real zero values, and deduplicates the in-flight query', async ({ page }, info) => {
  let count = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(summary, async (route) => {
    count++;
    await held;
    await route.fulfill({ json: { data: { totalBills: 0, pendingBilling: 0, billed: 0 } } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await expect(page.locator('.statistic-skeleton')).toHaveCount(3);
  await expect(values(page)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('dashboard-loading.png') });
  const consumer = page.evaluate(async () => {
    const queryPath = '/src/features/dashboard/queries.ts';
    const clientPath = '/src/app/providers/query-client.ts';
    const authPath = '/src/stores/auth.ts';
    const { dashboardSummaryOptions } = await import(queryPath);
    const { queryClient } = await import(clientPath);
    const { useAuth } = await import(authPath);
    await Promise.all(Array.from({ length: 2 }, () => queryClient.fetchQuery(dashboardSummaryOptions(useAuth.getState().user.id))));
  });
  release();
  await consumer;
  await expect(values(page)).toHaveText(['0', '0', '0']);
  await expect(page.getByText('No pending or billed orders yet.')).toBeVisible();
  expect(count).toBe(1);
});

test('reports API failure, retries, and labels cached values during interruption', async ({ page, context }) => {
  let fail = true;
  await page.route(summary, (route) => fail
    ? route.fulfill({ status: 500 })
    : route.continue());
  await signIn(page);
  await expect(page.getByText('Could not load current billing totals.')).toBeVisible();
  await expect(values(page)).toHaveText(['—', '—', '—']);
  fail = false;
  await page.getByRole('button', { name: 'Retry totals' }).click();
  await expect(values(page)).toHaveText(['2', '1', '1']);
  await context.setOffline(true);
  await expect(page.getByText('Offline. Showing the last available totals.')).toBeVisible();
  await expect(values(page)).toHaveText(['2', '1', '1']);
  const fetched = page.waitForResponse((response) => response.url().endsWith('/dashboard/summary'));
  await context.setOffline(false);
  expect((await fetched).status()).toBe(200);
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(await page.evaluate(async () => {
    const path = '/src/app/providers/query-client.ts';
    const { queryClient } = await import(path);
    return queryClient.getQueriesData({ queryKey: ['dashboard', 'summary'] }).length;
  })).toBe(0);
});

test('only confirmed count-changing order submissions invalidate the dashboard', async ({ page }) => {
  let count = 0;
  let pending = 1;
  let billed = 1;
  await page.route(summary, (route) => {
    count++;
    return route.fulfill({ json: { data: { totalBills: pending + billed, pendingBilling: pending, billed } } });
  });
  await page.route('**/api/v1/orders**', (route) => route.fulfill({
    json: { data: { previousInventoryRevision: '0', inventoryRevision: '0', affectedProducts: [], order: {} } },
  }));
  await signIn(page);
  await expect(values(page)).toHaveText(['2', '1', '1']);
  const submit = (method: string, path: string) => page.evaluate(async ({ method, path }) => {
    const module = '/src/features/orders/mutations.ts';
    const { submitOrderMutation } = await import(module);
    await submitOrderMutation({ method, path, body: { mutationRequestId: crypto.randomUUID() } });
  }, { method, path });
  await submit('patch', '/orders/example');
  expect(count).toBe(1);
  pending = 2;
  await submit('post', '/orders');
  await expect(values(page)).toHaveText(['3', '2', '1']);
  pending = 1;
  billed = 2;
  await submit('patch', '/orders/example/status');
  await expect(values(page)).toHaveText(['3', '1', '2']);
  billed = 1;
  await submit('post', '/orders/example/cancel');
  await expect(values(page)).toHaveText(['2', '1', '1']);
  expect(count).toBe(4);
});
