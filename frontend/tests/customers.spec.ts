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
  await row.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Customer restored.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Active customers', exact: true }).click();
  await expect(row).toBeVisible();
  expect([creates, updates, deletes]).toEqual([2, 2, 2]);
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
  const selector = page.getByRole('combobox', { name: 'Select customer' });
  await selector.selectOption(id);
  await expect(selector).toHaveValue(id);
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
  await expect(selector).toHaveValue('');
  await expect(selector.getByRole('option', { name: 'Fixture Customer' })).toHaveCount(0);
  expect(requests).toEqual([]);
});
