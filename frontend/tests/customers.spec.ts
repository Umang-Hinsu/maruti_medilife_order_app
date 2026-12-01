import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, test } from './browser-test';

const endpoint = '**/api/v1/customers';
const fixture = {
  id: randomUUID(), name: 'River Pharmacy', contactPerson: 'Amit', mobile: '+919876543210',
  city: 'Surat', address: 'Test address', gstin: null, active: true,
  createdAt: '2026-11-29T00:00:00.000Z', updatedAt: '2026-11-29T00:00:00.000Z',
};
async function signIn(page: Page) {
  await page.goto('/customers');
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/customers$/);
}

test('renders warm local customer rows on mobile, tablet and desktop', async ({ page, context }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await expect(page.getByRole('list', { name: 'Customers' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fixture Customer' })).toBeVisible();
  await page.getByRole('button', { name: 'Add customer' }).click();
  const mobileForm = page.getByRole('dialog');
  await expect(mobileForm.getByRole('textbox')).toHaveCount(2);
  await expect(mobileForm.locator('textarea')).toBeVisible();
  await mobileForm.getByRole('button', { name: 'Cancel' }).click();
  await page.screenshot({ path: info.outputPath('customers-mobile.png') });
  await page.setViewportSize({ width: 768, height: 850 });
  await expect(page.getByRole('list', { name: 'Customers' })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 850 });
  await expect(page.getByRole('table', { name: 'Customers' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('customers-desktop.png') });
  const calls: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/v1/customers')) calls.push(request.url()); });
  await page.getByRole('searchbox').fill('XTURE cus');
  await expect(page.getByRole('button', { name: 'Fixture Customer' })).toBeVisible();
  await page.getByRole('searchbox').fill('missing');
  await expect(page.getByText('No matching customers.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  expect(calls).toEqual([]);
  await page.getByRole('button', { name: 'Fixture Customer' }).click();
  await expect(page.getByRole('dialog').getByText('Fixture address')).toBeVisible();
  expect(calls).toHaveLength(1);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Fixture Customer' }).click();
  await page.getByRole('dialog', { name: 'Fixture Customer' }).getByRole('button', { name: 'Deactivate', exact: true }).click();
  await page.getByRole('dialog', { name: 'Deactivate customer' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog', { name: 'Fixture Customer' })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await context.setOffline(true);
  await expect(page.getByText('Cached customer information may be outdated.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add customer' })).toBeDisabled();
});

test('validates, creates, edits, deactivates and restores with revision-aware updates', async ({ page }, info) => {
  let current = { ...fixture };
  let revision = 0;
  let creates = 0;
  const mutation = () => ({ data: current, previousCustomerRevision: String(revision), customerRevision: String(++revision) });
  await page.route(endpoint, async (route) => {
    expect(route.request().postDataJSON()).toEqual({ name: fixture.name, address: null });
    creates++;
    if (creates === 1) return route.fulfill({ status: 400, json: { error: {
      code: 'INVALID_CUSTOMER_INPUT', message: 'Check the customer request fields.',
      details: [{ field: 'name', message: 'Fixture server validation error.' }],
    } } });
    await route.fulfill({ json: { ...mutation(), warnings: [{
      code: 'POSSIBLE_DUPLICATE_CUSTOMER', message: 'Match', truncated: false,
      matches: [{ id: fixture.id, active: true, fields: ['name'] }],
    }] } });
  });
  await page.route('**/api/v1/customers?**', (route) => route.fulfill({ json: {
    data: current.active ? [] : [current], pagination: { page: 1, limit: 25, hasMore: false },
  } }));
  let updates = 0;
  let deletes = 0;
  await page.route(`**/api/v1/customers/${fixture.id}`, async (route) => {
    const method = route.request().method();
    if (method === 'GET') return route.fulfill({ json: { data: current } });
    if (method === 'DELETE') {
      if (++deletes === 1) return route.fulfill({ status: 500 });
      current = { ...current, active: false };
    } else {
      if (++updates === 1) return route.fulfill({ status: 500 });
      expect(route.request().postDataJSON()).toEqual({ address: 'New delivery address' });
      current = { ...current, address: 'New delivery address' };
    }
    await route.fulfill({ json: mutation() });
  });
  await page.route(`**/api/v1/customers/${fixture.id}/restore`, async (route) => {
    current = { ...current, active: true };
    await route.fulfill({ json: mutation() });
  });

  await signIn(page);
  await expect(page.getByRole('button', { name: 'Fixture Customer' })).toBeVisible();
  await page.getByRole('button', { name: 'Add customer' }).click();
  const dialog = page.getByRole('dialog');
  await page.screenshot({ path: info.outputPath('customer-form.png') });
  await dialog.getByRole('button', { name: 'Save customer' }).click();
  await expect(dialog.getByText('Party Name is required.')).toBeVisible();
  await dialog.getByLabel('Party Name').fill('   ');
  await dialog.getByRole('button', { name: 'Save customer' }).click();
  await expect(dialog.getByText('Party Name is required.')).toBeVisible();
  await dialog.getByLabel('Party Name').fill(fixture.name);
  expect(creates).toBe(0);
  await dialog.evaluate((element) => {
    const form = element.querySelector('form')!;
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(dialog.getByText('Fixture server validation error.')).toBeVisible();
  expect(creates).toBe(1);
  await expect(dialog.getByLabel('Party Name')).toHaveValue(fixture.name);
  await dialog.getByRole('button', { name: 'Save customer' }).click();
  await expect(page.getByText('Possible duplicate customer')).toBeVisible();
  await expect(page.getByRole('row', { name: /River Pharmacy/ })).toBeVisible();
  await page.getByRole('searchbox').fill('River');
  await expect(page.getByRole('row', { name: /River Pharmacy/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Fixture Customer/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear search' }).click();
  const row = page.getByRole('row', { name: /River Pharmacy/ });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dialog.getByLabel('Address')).toHaveValue(fixture.address);
  await dialog.getByLabel('Address').fill('New delivery address');
  await dialog.getByRole('button', { name: 'Save customer' }).click();
  await expect(dialog.getByText('The server could not save the customer.', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save customer' }).click();
  await expect(dialog).toBeHidden();
  const deactivate = async () => {
    await row.getByRole('button', { name: 'Deactivate', exact: true }).click();
    await expect(dialog.getByText('Existing orders will remain available.', { exact: false })).toBeVisible();
    await dialog.getByRole('button', { name: 'Deactivate customer' }).click();
  };
  await deactivate();
  await expect(page.getByText('Could not deactivate the customer.')).toBeVisible();
  await deactivate();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Inactive customers', exact: true }).click();
  await page.getByRole('list', { name: 'Inactive customers' }).getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(page.getByText('Customer restored.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Active customers', exact: true }).click();
  await expect(row).toBeVisible();
  expect([creates, updates, deletes]).toEqual([2, 2, 2]);
});

test('aligns inactive cards with optional addresses and wrapped names across viewport widths', async ({ page }, info) => {
  const longName = 'Long Party Name ' + 'Pharmacy'.repeat(11);
  await page.route('**/api/v1/customers?**', (route) => route.fulfill({ json: {
    data: [
      { ...fixture, active: false, name: longName },
      { ...fixture, active: false, id: randomUUID(), name: 'No Address Pharmacy', address: null },
    ],
    pagination: { page: 1, limit: 25, hasMore: false },
  } }));
  await signIn(page);
  await page.getByRole('button', { name: 'Inactive customers', exact: true }).click();
  const cards = page.getByRole('list', { name: 'Inactive customers' }).getByRole('listitem');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Test address');
  await expect(cards.last().getByText('No Address Pharmacy', { exact: true })).toBeVisible();
  await expect(cards.last().locator('small')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Inactive customer pages' })).toHaveCount(0);
  for (const width of [320, 360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    for (const card of await cards.all()) {
      await expect(card.getByText('Inactive', { exact: true })).toBeVisible();
      const restore = card.getByRole('button', { name: 'Restore', exact: true });
      await expect(restore.locator('svg')).toBeVisible();
      const cardBounds = (await card.boundingBox())!;
      const textBounds = (await card.locator('.inactive-customer-text').boundingBox())!;
      const buttonBounds = (await restore.boundingBox())!;
      expect(buttonBounds.height).toBeGreaterThanOrEqual(44);
      expect(buttonBounds.x).toBeGreaterThan(textBounds.x + textBounds.width);
      expect(buttonBounds.x + buttonBounds.width).toBeLessThan(cardBounds.x + cardBounds.width);
      expect(Math.abs(buttonBounds.y + buttonBounds.height / 2 - cardBounds.y - cardBounds.height / 2)).toBeLessThan(1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (width === 320) {
      expect((await cards.first().getByText(longName, { exact: true }).boundingBox())!.height).toBeGreaterThan(48);
    }
    if (width === 320 || width === 1440) await page.screenshot({ path: info.outputPath(`inactive-customers-${width}.png`) });
  }
});

test('blocks duplicate restores, handles errors and returns from an emptied later page', async ({ page, context }) => {
  // Run the real mutation separately to preserve baseline revisions for other tests.
  const useRealRestore = process.env.MARUTI_LIVE_RESTORE === '1';
  await signIn(page);
  await expect(page.getByRole('button', { name: 'Fixture Customer', exact: true })).toBeVisible();
  let restored = false;
  let empty = false;
  let restoredId = '';
  let attempts = 0;
  let releaseRestore!: () => void;
  const heldRestore = new Promise<void>((resolve) => { releaseRestore = resolve; });
  const paths: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/v1/')) paths.push(new URL(request.url()).pathname); });
  await page.route('**/api/v1/customers?**', async (route) => {
    const url = new URL(route.request().url());
    const requestedPage = Number(url.searchParams.get('page'));
    const response = await route.fetch({ url: url.origin + url.pathname + '?active=false&page=1' });
    const original = await response.json();
    restoredId ||= original.data[0]?.id ?? '';
    await route.fulfill({ json: {
      data: requestedPage === 1 ? (empty ? [] : [fixture]) : restored ? [] : original.data,
      pagination: { page: requestedPage, limit: 25, hasMore: requestedPage === 1 && !restored },
    } });
  });
  await page.route('**/api/v1/customers/*/restore', async (route) => {
    expect(route.request().method()).toBe('PATCH');
    expect(new URL(route.request().url()).pathname).toBe(`/api/v1/customers/${restoredId}/restore`);
    if (++attempts === 1) return route.fulfill({ status: 500 });
    await heldRestore;
    if (!useRealRestore) {
      restored = true;
      return route.fulfill({ json: {
        data: { ...fixture, id: restoredId, name: 'Inactive Customer', address: null },
        previousCustomerRevision: '0', customerRevision: '1',
      } });
    }
    const response = await route.fetch();
    restored = response.ok();
    await route.fulfill({ response });
  });

  await page.getByRole('button', { name: 'Inactive customers', exact: true }).click();
  const list = page.getByRole('list', { name: 'Inactive customers' });
  const pagination = page.getByRole('navigation', { name: 'Inactive customer pages' });
  await expect(pagination.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await pagination.getByRole('button', { name: 'Next' }).click();
  await expect(list.getByText('Inactive Customer', { exact: true })).toBeVisible();
  await expect(pagination.getByRole('button', { name: 'Previous' })).toBeEnabled();
  await expect(pagination.getByRole('button', { name: 'Next' })).toBeDisabled();
  const restore = list.getByRole('button', { name: 'Restore', exact: true });
  await restore.click();
  await expect(page.getByRole('alert')).toHaveText('Could not restore the customer.');
  await expect(restore).toBeEnabled();
  await restore.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  try {
    const loading = list.getByRole('button', { name: 'Restoring…', exact: true });
    await expect(loading).toBeDisabled();
    await expect(loading).toHaveAttribute('aria-busy', 'true');
    await expect(pagination.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await expect(list.getByText('Inactive Customer', { exact: true })).toBeVisible();
    await expect.poll(() => attempts).toBe(2);
  } finally {
    releaseRestore();
  }
  await expect(page.getByText('Customer restored.', { exact: true })).toBeVisible();
  await expect(list.getByText(fixture.name, { exact: true })).toBeVisible();
  await expect(list.getByText('Inactive Customer', { exact: true })).toHaveCount(0);
  await expect(pagination).toHaveCount(0);
  const cached = await page.evaluate(async (id) => {
    const module = '/src/lib/sync/repository.ts';
    const { getCachedCustomer } = await import(module) as typeof import('../src/lib/sync/repository');
    const result = await getCachedCustomer(id);
    return result.available ? result.data?.id : undefined;
  }, restoredId);
  expect(cached).toBe(restoredId);
  await page.getByRole('button', { name: 'Active customers', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Inactive Customer', exact: true })).toBeVisible();
  expect(paths.filter((path) => /\/(inventory|sync)\//.test(path))).toEqual([]);
  expect(attempts).toBe(2);

  await page.getByRole('button', { name: 'Inactive customers', exact: true }).click();
  await expect(restore).toBeEnabled();
  await context.setOffline(true);
  await expect(restore).toBeDisabled();
  await expect(page.getByText('Connect to browse or restore inactive customers.')).toBeVisible();
  await context.setOffline(false);
  empty = true;
  await page.reload();
  await page.getByRole('button', { name: 'Inactive customers', exact: true }).click();
  await expect(page.getByText('No inactive customers', { exact: true })).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect(pagination).toHaveCount(0);
});

test('measures local search for 200 cached customers', async ({ page }) => {
  await page.route('**/api/v1/customers/snapshot', (route) => route.fulfill({ json: { data: {
    customerRevision: '0', snapshotAt: fixture.updatedAt,
    customers: Array.from({ length: 200 }, (_, index) => ({ ...fixture, id: randomUUID(), name: `Benchmark Shop ${index}` })),
  } } }));
  await signIn(page);
  await expect(page.getByRole('button', { name: 'Benchmark Shop 199', exact: true })).toBeVisible();
  const measurement = await page.evaluate(async () => {
    const module = '/src/lib/sync/repository.ts';
    const { searchCachedCustomers } = await import(module);
    const times: number[] = [];
    for (let index = 0; index < 24; index++) {
      const start = performance.now();
      const result = await searchCachedCustomers('shop 1');
      if (!result.available || !result.data.length) throw new Error('Missing search results');
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    return [times[12], times[22]];
  });
  console.log(`Customer cache search (200 records, 24 lookups): median ${measurement[0].toFixed(1)} ms, p95 ${measurement[1].toFixed(1)} ms`);
});

test('selector clears a customer that becomes inactive and does not fetch candidates', async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('button', { name: 'Fixture Customer' })).toBeVisible();
  const requests: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/v1/')) requests.push(request.url()); });
  const id = await page.evaluate(async () => {
    const repository = '/src/lib/sync/repository.ts';
    const fixtureModule = '/tests/ui-fixture.tsx';
    const { searchCachedCustomers } = await import(repository);
    const { mountCustomerSelector } = await import(fixtureModule);
    const row = (await searchCachedCustomers()).data[0];
    const host = document.createElement('div');
    document.querySelector('main')!.append(host);
    mountCustomerSelector(host);
    return row.id as string;
  });
  const selector = page.getByRole('list', { name: 'Matching customers' });
  await selector.getByRole('button', { name: /Fixture Customer/ }).click();
  await expect(page.getByRole('button', { name: 'Change customer' })).toBeVisible();
  await page.evaluate(async (id) => {
    const mutations = '/src/lib/sync/mutations.ts';
    const repository = '/src/lib/sync/repository.ts';
    const { applyCustomerResult } = await import(mutations);
    const { getCachedCustomer } = await import(repository);
    const current = (await getCachedCustomer(id)).data;
    await applyCustomerResult({
      data: { ...current, address: null, gstin: null, active: false },
      previousCustomerRevision: '0', customerRevision: '1',
    });
  }, id);
  await expect(page.getByRole('button', { name: 'Change customer' })).toHaveCount(0);
  await expect(page.getByText('No active customers.', { exact: true }).last()).toBeVisible();
  expect(requests).toEqual([]);
});
