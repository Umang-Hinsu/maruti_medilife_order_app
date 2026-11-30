import type { Page } from '@playwright/test';
import { expect, test } from './browser-test';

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
const ready = (page: Page) => expect(page.locator('.cache-sync summary')).toHaveText('Cache status');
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
  expect(stored.version).toBe(3);
  expect(stored.products).toHaveLength(2);
  expect(stored.customers).toHaveLength(1);
  expect(stored.metadata).toHaveLength(3);
  expect(stored.products.find((row) => row.name === 'Zero Stock')).toMatchObject({ stockQuantity: 0, mrp: '12.30', imagePath: 'images/zero.png' });
  expect(stored.metadata.find((row) => row.key === 'inventory')).toMatchObject({ etag: expect.stringMatching(/inventory-v1-0/) });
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
  expect(seen).toEqual([{ status: 304, etag: 'W/"inventory-v1-0"' }]);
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
  await expect(page.locator('.cache-sync summary')).toContainText('may be outdated');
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
  await expect(page.locator('.cache-sync summary')).toContainText('Browser cache is unavailable');
});
