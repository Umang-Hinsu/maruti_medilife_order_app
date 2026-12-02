import type { Page } from '@playwright/test';
import { expect, test, waitForDataSync } from './browser-test';

const snapshotPath = (dataset: string) => `**/api/v1/${dataset}/snapshot`;
const versionPath = '**/api/v1/sync/version';
const apiPaths = ['/sync/version', '/inventory/snapshot', '/customers/snapshot'];
const signIn = async (page: Page, username = 'browser-active') => {
  await page.goto('/login');
  await page.getByLabel('Username').fill(username);
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
};
const ready = waitForDataSync;
const requests = (page: Page) => {
  const paths: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    if (apiPaths.includes(path)) paths.push(path);
  });
  return paths;
};

type Fixture = typeof import('./sync-browser');
type Action = keyof Fixture;
async function run<K extends Action>(page: Page, name: K, ...args: Parameters<Fixture[K]>): Promise<Awaited<ReturnType<Fixture[K]>>> {
  return page.evaluate(async ({ name, args }) => {
    const path = '/tests/sync-browser.ts';
    const fixture = await import(path);
    return fixture[name](...args);
  }, { name, args });
}

const syncHeading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true });
const openSync = (page: Page) => page.getByRole('navigation', { name: 'Desktop navigation' })
  .getByRole('link', { name: 'Data synchronization', exact: true }).click();

test('centralizes responsive sync controls and displays verified local counts and times', async ({ page }, info) => {
  const calls = requests(page);
  let begin!: () => void;
  const startup = new Promise<void>((resolve) => { begin = resolve; });
  await page.route(versionPath, async (route) => { await startup; await route.continue(); });
  await page.setViewportSize({ width: 390, height: 850 });
  try {
    await signIn(page);
    await expect(page.getByText('Cache status', { exact: true })).toHaveCount(0);
    const nav = page.getByRole('navigation', { name: 'Mobile navigation' });
    await expect(nav.getByRole('link')).toHaveCount(4);
    await nav.getByRole('button', { name: 'More' }).click();
    const more = page.getByRole('navigation', { name: 'More features' });
    await expect(more.getByText(/install app/i)).toHaveCount(0);
    await more.getByRole('link', { name: 'Data synchronization' }).click();
    await expect(page).toHaveURL(/\/sync$/);
    await expect(syncHeading(page, 'Synchronizing data')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Synchronizing data' })).toBeDisabled();
    await expect(page.getByText('Active products', { exact: true })).toHaveCount(0);
  } finally {
    begin();
  }
  await expect(syncHeading(page, 'All data up to date')).toBeVisible();
  const inventory = page.getByRole('region', { name: 'Inventory' });
  const customers = page.getByRole('region', { name: 'Customers' });
  await expect(inventory.getByText('Active products').locator('..').locator('dd')).toHaveText('2');
  await expect(inventory.getByText('Active companies').locator('..').locator('dd')).toHaveText('1');
  await expect(customers.getByText('Active customers').locator('..').locator('dd')).toHaveText('1');
  await expect(inventory.getByText('Last synchronized').locator('..').locator('time')).toBeVisible();
  await expect(customers.getByText('Last synchronized').locator('..').locator('time')).toBeVisible();
  await expect(page.getByText('Last successful version check', { exact: false })).toBeVisible();
  expect([...calls].sort()).toEqual([...apiPaths].sort());
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (width === 390 || width === 1440) await page.screenshot({ path: info.outputPath(`data-sync-${width}.png`) });
  }
  await expect(page.getByRole('navigation', { name: 'Desktop navigation' }).getByRole('link', { name: 'Data synchronization' }))
    .toHaveAttribute('aria-current', 'page');
});

test('deduplicates manual checks, preserves downloads and labels an expired check without polling', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await ready(page);
  await openSync(page);
  await expect(syncHeading(page, 'All data up to date')).toBeVisible();
  const inventory = page.getByRole('region', { name: 'Inventory' });
  const download = inventory.getByText('Last snapshot download').locator('..').locator('time');
  const downloadedAt = await download.getAttribute('datetime');
  const lastCheck = page.getByText('Last successful version check').locator('time');
  const checkedAt = await lastCheck.getAttribute('datetime');
  await page.evaluate(async () => {
    const cache = await caches.open('fixture-unrelated');
    await cache.put('/fixture-only', new Response('test fixture'));
  });
  const calls = requests(page);
  const freshness = await page.evaluate(async () => {
    const module = '/src/lib/sync/service.ts';
    return (await import(module) as typeof import('../src/lib/sync/service')).syncFreshnessMs;
  });
  await page.clock.fastForward(freshness + 100);
  await expect(syncHeading(page, 'Data needs refreshing')).toBeVisible();
  expect(calls).toEqual([]);
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  await page.route(versionPath, async (route) => { await waiting; await route.continue(); });
  const refresh = page.getByRole('button', { name: 'Refresh data' });
  await refresh.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  try {
    await expect(page.getByRole('button', { name: 'Synchronizing data' })).toBeDisabled();
    await expect.poll(() => calls).toEqual(['/sync/version']);
  } finally {
    release();
  }
  await expect(syncHeading(page, 'All data up to date')).toBeVisible();
  await expect(download).toHaveAttribute('datetime', downloadedAt!);
  await expect(lastCheck).not.toHaveAttribute('datetime', checkedAt!);
  expect(calls).toEqual(['/sync/version']);
  expect(await page.evaluate(async () => (await (await caches.open('fixture-unrelated')).match('/fixture-only'))?.text())).toBe('test fixture');
  await page.clock.fastForward(freshness + 100);
  await expect(syncHeading(page, 'Data needs refreshing')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(syncHeading(page, 'All data up to date')).toBeVisible();
  expect(calls).toEqual(['/sync/version', '/sync/version']);
  await expect(download).toHaveAttribute('datetime', downloadedAt!);
});

test('reports offline, backend failure and partial success while preserving valid inventory', async ({ page, context }) => {
  await signIn(page);
  await ready(page);
  await openSync(page);
  const refresh = page.getByRole('button', { name: 'Refresh data' });
  const inventory = page.getByRole('region', { name: 'Inventory' });
  const customers = page.getByRole('region', { name: 'Customers' });
  await expect(syncHeading(page, 'All data up to date')).toBeVisible();
  await context.setOffline(true);
  await expect(syncHeading(page, 'You are offline')).toBeVisible();
  await expect(refresh).toBeDisabled();
  await expect(inventory.getByText('Active products')).toBeVisible();
  await context.setOffline(false);
  await expect(syncHeading(page, 'All data up to date')).toBeVisible();
  await page.route(versionPath, (route) => route.abort('failed'));
  await refresh.click();
  await expect(syncHeading(page, 'Synchronization failed')).toBeVisible();
  await expect(page.getByText('The server could not be reached.', { exact: false })).toBeVisible();
  await expect(refresh).toBeEnabled();
  const base = await run(page, 'inspect');
  const paths = requests(page);
  await page.route(versionPath, (route) => route.fulfill({ json: { data: { inventoryRevision: '1', customerRevision: '1' } } }));
  await page.route(snapshotPath('inventory'), (route) => route.fulfill({ status: 503 }));
  await page.route(snapshotPath('customers'), (route) => route.fulfill({ json: { data: {
    customerRevision: '1', snapshotAt: new Date().toISOString(), customers: [],
  } } }));
  await refresh.click();
  await expect(syncHeading(page, 'Synchronization failed')).toBeVisible();
  await expect(inventory.getByText('Synchronization failed', { exact: true })).toBeVisible();
  await expect(customers.getByText('Up to date', { exact: true })).toBeVisible();
  await expect(customers.getByText('Active customers').locator('..').locator('dd')).toHaveText('0');
  expect((await run(page, 'inspect')).products).toEqual(base.products);
  expect([...paths].sort()).toEqual([...apiPaths].sort());
  await page.route(snapshotPath('inventory'), (route) => route.fulfill({ json: { data: {
    inventoryRevision: '1', snapshotAt: new Date().toISOString(), companies: [], products: [],
  } } }));
  paths.length = 0;
  await refresh.click();
  await expect(syncHeading(page, 'All data up to date')).toBeVisible();
  await expect(inventory.getByText('Active products').locator('..').locator('dd')).toHaveText('0');
  expect(paths).toEqual(['/sync/version', '/inventory/snapshot']);
});

test('initial sync, reuse and indexed search use the real backend contracts', async ({ page, context }) => {
  const calls = requests(page);
  let exposedHeaders: string | undefined;
  await page.route(snapshotPath('inventory'), async (route) => {
    const response = await route.fetch({ headers: { ...route.request().headers(), origin: 'http://localhost:5301' } });
    exposedHeaders = response.headers()['access-control-expose-headers'];
    await route.fulfill({ response });
  });
  await signIn(page);
  await ready(page);
  expect(exposedHeaders).toContain('ETag');
  expect([...calls].sort()).toEqual([...apiPaths].sort());
  const stored = await run(page, 'inspect');
  expect(stored.version).toBe(5);
  expect(stored.products).toHaveLength(2);
  expect(stored.customers).toHaveLength(1);
  expect(stored.metadata).toHaveLength(3);
  expect(stored.products.find((row) => row.name === 'Zero Stock')).toMatchObject({ stockQuantity: 0, mrp: '12.30', imagePath: 'images/zero.png' });
  expect(stored.metadata.find((row) => row.key === 'inventory')).toMatchObject({ etag: expect.stringMatching(/inventory-v3-0/) });
  const found = await run(page, 'search');
  expect(found.wrongCompany).toMatchObject({ available: true, data: [] });
  expect(found.product).toMatchObject({ available: true, data: { name: 'Zero Stock' } });
  expect(found.customer).toMatchObject({ available: true, data: { name: 'Fixture Customer', address: 'Fixture address' } });
  expect(calls).toHaveLength(3);
  console.log(`Initial fixture cache serialized size: ${stored.serializedBytes} bytes, IndexedDB estimate: ${stored.indexedDbBytes ?? "unavailable"}`);
  calls.length = 0;
  await page.reload();
  await ready(page);
  expect(calls).toEqual(['/sync/version']);

  const other = await context.newPage();
  const otherCalls = requests(other);
  await other.goto('/');
  await ready(other);
  expect(otherCalls).toEqual(['/sync/version']);
  expect((await run(other, 'inspect')).metadata).toEqual(stored.metadata);
});

test('valid 304 keeps rows and incomplete rows trigger an unconditional replacement', async ({ page }) => {
  await signIn(page);
  await ready(page);
  const seen: Array<{ status: number; etag?: string }> = [];
  page.on('response', (response) => {
    if (response.url().endsWith('/inventory/snapshot')) {
      seen.push({ status: response.status(), etag: response.request().headers()['if-none-match'] });
    }
  });
  await run(page, 'revalidateInventory');
  await run(page, 'reload');
  expect(seen).toEqual([{ status: 304, etag: 'W/"inventory-v3-0"' }]);
  await run(page, 'corruptInventory');
  await run(page, 'reload');
  expect(seen[1]).toEqual({ status: 200, etag: undefined });
  expect((await run(page, 'inspect')).products).toHaveLength(2);
});

test('dataset mismatches fetch only the affected snapshots and failures preserve valid rows', async ({ page }) => {
  await signIn(page);
  await ready(page);
  const base = await run(page, 'inspect');
  const calls = requests(page);
  let inventoryRevision = '1';
  let customerRevision = '0';
  let failInventory = true;
  await page.route(versionPath, (route) => route.fulfill({ json: { data: { inventoryRevision, customerRevision } } }));
  await page.route(snapshotPath('inventory'), (route) => failInventory
    ? route.fulfill({ status: 503 })
    : route.fulfill({ json: { data: {
      snapshotAt: new Date().toISOString(), inventoryRevision, companies: base.companies, products: base.products.slice(0, 1),
    } } }));
  await page.route(snapshotPath('customers'), (route) => route.fulfill({ json: { data: {
    snapshotAt: new Date().toISOString(), customerRevision, customers: [],
  } } }));
  await run(page, 'concurrentRefresh');
  expect(calls).toEqual(['/sync/version', '/inventory/snapshot']);
  expect(await run(page, 'inspect')).toMatchObject({ products: base.products, state: 'stale' });
  failInventory = false;
  await run(page, 'reload');
  expect((await run(page, 'inspect')).products).toHaveLength(1);
  calls.length = 0;
  customerRevision = '1';
  await run(page, 'reload');
  expect(calls).toEqual(['/sync/version', '/customers/snapshot']);
  expect((await run(page, 'inspect')).customers).toEqual([]);
  calls.length = 0;
  inventoryRevision = '9007199254740993';
  customerRevision = '2';
  await run(page, 'reload');
  expect([...calls].sort()).toEqual([...apiPaths].sort());
});

test('partial order and customer deltas advance only their own revisions', async ({ page }) => {
  await signIn(page);
  await ready(page);
  const { products } = await run(page, 'inspect');
  const calls = requests(page);
  const order = {
    previousInventoryRevision: '0', inventoryRevision: '1',
    affectedProducts: [
      { productId: products[0].id, stockQuantity: 3, active: true },
      { productId: products[1].id, stockQuantity: 0, active: false },
    ],
  };
  await run(page, 'orderDelta', order);
  await run(page, 'orderDelta', { ...order, affectedProducts: [{ productId: products[0].id, stockQuantity: 100, active: true }] });
  expect((await run(page, 'inspect')).products).toEqual([{ ...products[0], stockQuantity: 3 }]);
  const id = await run(page, 'addCustomer');
  expect((await run(page, 'inspect')).customers.find((row) => row.id === id)).toMatchObject({ address: 'Delta address' });
  await run(page, 'editCustomer', id);
  expect((await run(page, 'inspect')).customers.find((row) => row.id === id)).toMatchObject({ name: 'Edited Customer', address: 'Edited address' });
  await run(page, 'changeCustomer', id, 'delete');
  expect((await run(page, 'inspect')).customers.some((row) => row.id === id)).toBe(false);
  await run(page, 'changeCustomer', id, 'restore');
  expect((await run(page, 'inspect')).customers.some((row) => row.id === id)).toBe(true);
  expect(calls).toEqual([]);
});

test('older snapshots and storage failures cannot overwrite a committed cache', async ({ page }) => {
  await signIn(page);
  await ready(page);
  const base = await run(page, 'inspect');
  const revision = base.metadata.find((row) => row.key === 'inventory');
  if (!revision || revision.key !== 'inventory') throw new Error('Missing inventory metadata');
  const next = (BigInt(revision.revision) + 1n).toString();
  let snapshotRevision = revision.revision;
  await page.route(versionPath, (route) => route.fulfill({ json: { data: { inventoryRevision: next, customerRevision: '0' } } }));
  await page.route(snapshotPath('inventory'), (route) => route.fulfill({ json: { data: {
    snapshotAt: new Date().toISOString(), inventoryRevision: snapshotRevision, companies: [], products: [],
  } } }));
  await run(page, 'importDelta', { baseRevision: revision.revision, inventoryRevision: next });
  expect(await run(page, 'inspect')).toMatchObject({ products: base.products, state: 'stale' });
  snapshotRevision = next;
  await page.evaluate(async () => {
    const path = '/tests/sync-browser.ts';
    const fixture = await import(path);
    const restore = fixture.quotaFailure();
    try { await fixture.reload(); } finally { restore(); }
  });
  expect(await run(page, 'inspect')).toMatchObject({ products: base.products, state: 'stale' });
  await run(page, 'reload');
  expect(await run(page, 'inspect')).toMatchObject({ products: [], state: 'current' });
});

test('reconnect checks revisions and a late snapshot cannot repopulate the cache after logout', async ({ page, context }) => {
  await signIn(page);
  await ready(page);
  const calls = requests(page);
  await context.setOffline(true);
  await expect(page.getByText('Device is offline.', { exact: false })).toBeVisible();
  await context.setOffline(false);
  await ready(page);
  expect(calls).toEqual(['/sync/version']);
  const base = await run(page, 'inspect');
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await page.route(versionPath, (route) => route.fulfill({ json: { data: { inventoryRevision: '999', customerRevision: '0' } } }));
  await page.route(snapshotPath('inventory'), async (route) => {
    await hold;
    await route.fulfill({ json: { data: {
      inventoryRevision: '999', snapshotAt: new Date().toISOString(), companies: base.companies, products: base.products,
    } } }).catch(() => undefined);
  });
  const requested = page.waitForRequest((request) => request.url().endsWith('/inventory/snapshot'));
  const pending = run(page, 'reload');
  await requested;
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You are signed out.', { exact: true })).toBeVisible();
  release();
  await pending;
  expect(await run(page, 'inspect')).toMatchObject({ companies: [], products: [], customers: [], metadata: [] });
});

test('changing account isolates cache ownership across tabs', async ({ page, context }) => {
  await signIn(page);
  await ready(page);
  const initial = await run(page, 'inspect');
  const other = await context.newPage();
  await other.goto('/');
  await ready(other);
  // Remove only the cookie to start a new login without clearing IndexedDB first.
  await context.clearCookies();
  const newAccount = await context.newPage();
  await newAccount.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 401 }));
  await signIn(newAccount, 'browser-other');
  await ready(newAccount);
  const changed = await run(newAccount, 'inspect');
  expect(changed.metadata.find((row) => row.key === 'owner')?.userId)
    .not.toBe(initial.metadata.find((row) => row.key === 'owner')?.userId);
  await expect(other).toHaveURL(/\/login$/);
  expect((await run(other, 'search')).companies).toMatchObject({ available: false });
});

test('a real image delta updates the shared cache without downloading a snapshot', async ({ page, context }) => {
  await signIn(page);
  await ready(page);
  const other = await context.newPage();
  await other.goto('/');
  await ready(other);
  const allCalls = requests(page);
  const { products } = await run(page, 'inspect');
  const id = products[0].id;
  await run(page, 'updateImage', id);
  expect((await run(other, 'inspect')).products.find((row) => row.id === id)?.imagePath).toBe('images/updated.png');
  expect(allCalls).toEqual([]);
  const otherCalls = requests(other);
  await Promise.all([run(page, 'reload'), run(other, 'reload')]);
  expect([...allCalls, ...otherCalls]).toEqual(['/sync/version', '/sync/version']);
  allCalls.length = 0;
  otherCalls.length = 0;
  await run(page, 'updateImage', id, 'images/remote.png', false);
  await Promise.all([run(page, 'reload'), run(other, 'reload')]);
  expect([...allCalls, ...otherCalls].sort()).toEqual(['/inventory/snapshot', '/sync/version', '/sync/version']);
  expect((await run(other, 'inspect')).products.find((row) => row.id === id)?.imagePath).toBe('images/remote.png');
});

test('unavailable IndexedDB keeps sign-in usable and reports the cache failure', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });
  });
  await signIn(page);
  await page.getByRole('navigation', { name: 'Desktop navigation' }).getByRole('link', { name: 'Data synchronization' }).click();
  await expect(page.getByText('Local storage is unavailable.', { exact: false })).toBeVisible();
});

test('applies a business reset snapshot and removes only product image caches', async ({ page }) => {
  await signIn(page);
  await ready(page);
  const initial = await run(page, 'inspect');
  await run(page, 'updateImage', initial.products[0].id, 'images/before-reset.png');
  await openSync(page);
  await expect(syncHeading(page, 'All data up to date')).toBeVisible();
  await page.evaluate(async () => {
    await Promise.all(['maruti-product-thumbnails-v1', 'maruti-product-full-images-v1', 'fixture-shell']
      .map((key) => caches.open(key)));
  });
  const { metadata } = await run(page, 'inspect');
  const revision = (dataset: 'inventory' | 'customers') => {
    const row = metadata.find((item) => item.key === dataset);
    if (!row || row.key === 'owner') throw new Error(`Missing ${dataset} revision`);
    return row.revision;
  };
  // An older installed frontend may already have stored this inventory revision without the reset marker.
  const inventoryRevision = revision('inventory');
  const customerRevision = (BigInt(revision('customers')) + 1n).toString();
  const resetAt = new Date().toISOString();
  await page.route(versionPath, (route) => route.fulfill({ json: { data: {
    inventoryRevision, customerRevision, resetRevision: inventoryRevision,
  } } }));
  await page.route(snapshotPath('inventory'), (route) => route.fulfill({ json: { data: {
    inventoryRevision, resetRevision: inventoryRevision, snapshotAt: resetAt, companies: [], products: [],
  } } }));
  await page.route(snapshotPath('customers'), (route) => route.fulfill({ json: { data: {
    customerRevision, snapshotAt: resetAt, customers: [],
  } } }));
  await page.getByRole('button', { name: 'Refresh data' }).click();
  await expect.poll(() => run(page, 'inspect')).toMatchObject({ companies: [], products: [], customers: [] });
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(['fixture-shell']);
});
