import type { Page } from '@playwright/test';
import { expect, test } from './browser-test';

test.skip(process.env.MARUTI_PWA_PREVIEW !== '1', 'Requires the production preview and an isolated backend.');

async function signIn(page: Page) {
  const loadStarted = performance.now();
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  console.log(`Local production preview navigation to visible login ${(performance.now() - loadStarted).toFixed(1)} ms.`);
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
}

const catalog = (page: Page) => page.evaluate(() => new Promise<{ counts: number[]; epoch?: string }>((resolve, reject) => {
  const request = indexedDB.open('maruti-medilife');
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const names = ['companies', 'products', 'customers', 'sync_metadata'];
    const tx = db.transaction(names);
    const counts = names.map((name) => tx.objectStore(name).count());
    const owner = tx.objectStore('sync_metadata').get('owner');
    tx.oncomplete = () => {
      db.close();
      resolve({ counts: counts.map(({ result }) => result), epoch: owner.result?.epoch });
    };
    tx.onerror = () => { db.close(); reject(tx.error); };
  };
}));

test('serves an installable manifest, public shell only, and protected offline navigation', async ({ page, context, request }) => {
  await signIn(page);
  const cdp = await context.newCDPSession(page);
  const manifestResponse = await request.get('/manifest.webmanifest');
  expect(manifestResponse.headers()['content-type']).toMatch(/application\/(?:manifest\+)?json/);
  const manifest = await cdp.send('Page.getAppManifest');
  expect(manifest.errors).toEqual([]);
  const details = JSON.parse(manifest.data!);
  expect(details).toMatchObject({
    name: 'Maruti Medilife', short_name: 'Maruti Medilife', id: '/', scope: '/',
    start_url: '/', display: 'standalone', lang: 'en-IN',
  });
  const problems = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors;
  expect(problems.filter(({ errorId }) => errorId !== 'in-incognito')).toEqual([]);
  for (const icon of details.icons) {
    const response = await request.get(icon.src);
    expect(response.headers()['content-type']).toContain('image/png');
    expect((await response.body()).subarray(1, 4).toString()).toBe('PNG');
  }
  for (const [path, type] of [
    ['/sw.js', /javascript/], ['/icons/apple-touch-icon.png', /image\/png/], ['/icons/favicon.ico', /image\//],
  ] as const) {
    expect((await request.get(path)).headers()['content-type']).toMatch(type);
  }
  expect(await page.evaluate(async () => {
    const response = await fetch('/api/v1/health');
    return response.headers.get('Content-Type');
  })).toContain('application/json');
  await expect.poll(async () => (await catalog(page)).counts[3]).toBe(3);
  const cached = await page.evaluate(async () => {
    const names = await caches.keys();
    return (await Promise.all(names.map(async (name) => (await (await caches.open(name)).keys()).map(
      (entry) => new URL(entry.url).pathname,
    )))).flat();
  });
  expect(cached).toContain('/index.html');
  expect(cached).toContain('/icons/icon-512.png');
  expect(cached.filter((path) => !/^\/(?:icons|assets)\//.test(path)).sort()).toEqual([
    '/index.html', '/manifest.webmanifest',
  ]);

  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('button', { name: 'Install App' }).click();
  await expect(page.getByText('iPhone or iPad Safari')).toBeVisible();
  await page.keyboard.press('Escape');

  await context.setOffline(true);
  await page.getByRole('link', { name: 'Products', exact: true }).click();
  await expect(page.getByText('Available Stock', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'View details for Available Stock' }).click();
  await expect(page.getByRole('heading', { name: 'Available Stock' })).toBeVisible();
  const offlineShell = await page.reload();
  expect(offlineShell?.fromServiceWorker()).toBe(true);
  await expect(page.getByRole('heading', { name: 'Session unavailable' })).toBeVisible();
  const syncShell = await page.goto('/sync');
  expect(syncShell?.fromServiceWorker()).toBe(true);
  await expect(page.getByRole('heading', { name: 'Session unavailable' })).toBeVisible();
  await expect(page.goto('/api/v1/auth/me')).rejects.toThrow();
});

for (const mode of ['accepted', 'dismissed', 'standalone'] as const) {
  test(`handles app installation state: ${mode}`, async ({ page }) => {
    if (mode === 'standalone') {
      await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    }
    await signIn(page);
    await page.getByRole('button', { name: 'Account', exact: true }).click();
    const install = page.getByRole('button', { name: 'Install App', exact: true });
    if (mode === 'standalone') {
      await expect(install).toHaveCount(0);
      return;
    }
    const promptCalls = () => page.evaluate(() => Number(document.documentElement.dataset.promptCalls ?? 0));
    const publishPrompt = () => page.evaluate((outcome) => {
      const event = new Event('beforeinstallprompt', { cancelable: true });
      window.dispatchEvent(Object.assign(event, { prompt: async () => {
        const root = document.documentElement;
        root.dataset.promptCalls = String(Number(root.dataset.promptCalls ?? 0) + 1);
        return { outcome };
      } }));
    }, mode);
    await publishPrompt();
    expect(await promptCalls()).toBe(0);
    await install.click();
    await expect.poll(promptCalls).toBe(1);
    if (mode === 'accepted') {
      await expect(install).toHaveCount(0);
    } else {
      const instructions = page.getByRole('button', { name: 'Installation instructions' });
      await expect(instructions).toBeVisible();
      await publishPrompt();
      await instructions.click();
      expect(await promptCalls()).toBe(1);
    }
  });
}

test('defers updates, protects drafts and unknown requests, coordinates windows, and preserves IndexedDB', async ({ page, context }) => {
  await signIn(page);
  await expect.poll(async () => (await catalog(page)).counts[3]).toBe(3);
  const previous = await catalog(page);
  await page.getByRole('navigation', { name: 'Desktop navigation' }).getByRole('link', { name: 'Orders', exact: true }).click();
  await page.getByRole('link', { name: 'New order' }).click();
  await page.getByRole('combobox', { name: 'Search customers' }).fill('fixture');
  await page.getByRole('option', { name: /Fixture Customer/ }).click();
  await page.getByRole('button', { name: 'Add Available Stock' }).click();
  await page.getByRole('button', { name: 'Add to order' }).click();

  await page.evaluate(async () => {
    await fetch('/__test-publish-worker', { method: 'POST' });
    await (await navigator.serviceWorker.ready).update();
  });
  const update = page.getByRole('button', { name: 'Update Now' });
  await expect(update).toBeDisabled();
  await page.getByRole('button', { name: 'Later', exact: true }).click();
  await expect(update).toBeHidden();
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('button', { name: 'App update' }).click();
  await expect(update).toBeDisabled();

  await page.route('**/api/v1/orders', async (route) => {
    if (route.request().method() === 'POST') return route.abort('timedout');
    await route.continue();
  });
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.getByText('The server outcome is unknown.', { exact: false })).toBeVisible();
  await expect(update).toBeDisabled();
  await page.unroute('**/api/v1/orders');
  await page.getByRole('button', { name: 'Check connection' }).click();
  await page.getByRole('button', { name: 'Retry original submission' }).click();
  await expect(page.getByRole('heading', { name: /^Order ORD-/ })).toBeVisible();

  const documentPath = await page.getByRole('link', { name: 'View order document' }).getAttribute('href');
  const documentResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname === `/api/v1${documentPath}`);
  await page.goto(documentPath!);
  expect((await documentResponse).fromServiceWorker()).toBe(false);
  await expect(page.getByRole('article', { name: 'Printable order document' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeEnabled();

  await page.goto('/stock-import');
  await page.getByLabel('Excel workbook').setInputFiles({
    name: 'ProductLedger.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('temporary workbook'),
  });
  await expect(update).toBeDisabled();
  let finishPreview!: () => void;
  const previewHeld = new Promise<void>((resolve) => { finishPreview = resolve; });
  await page.route('**/api/v1/stock-imports/preview', async (route) => {
    await previewHeld;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Preview workbook' }).click();
  await expect(page.getByRole('button', { name: 'Validating workbook…' })).toBeDisabled();
  await expect(update).toBeDisabled();
  finishPreview();
  await page.getByRole('button', { name: 'Remove workbook' }).click();

  const [obsoleteCache, unrelatedCache] = await page.evaluate(async () => {
    const names = [`workbox-precache-v1-${location.origin}/`, 'unrelated-fixture-cache'];
    await Promise.all(names.map((name) => caches.open(name)));
    return names;
  });
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await update.click();
  await expect(page.getByText('Close other Maruti Medilife tabs or windows, then try again.')).toBeVisible();
  await other.close();
  const reload = page.waitForEvent('framenavigated', (frame) => frame === page.mainFrame());
  await update.click();
  await reload;
  await expect(page.getByRole('heading', { name: 'Stock import' })).toBeVisible();
  await expect(update).toBeHidden();
  expect(await catalog(page)).toEqual(previous);
  const remainingCaches = await page.evaluate(() => caches.keys());
  expect(remainingCaches).toContain(unrelatedCache);
  expect(remainingCaches).not.toContain(obsoleteCache);
  expect(await page.evaluate(async () => Boolean(await caches.match('/index.html', { ignoreSearch: true })))).toBe(true);
  const signedInTab = await context.newPage();
  await signedInTab.goto('/');
  await expect(signedInTab.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(signedInTab).toHaveURL(/\/login$/);
  await expect.poll(async () => (await catalog(page)).counts).toEqual([0, 0, 0, 0]);
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
});
