import type { Page } from '@playwright/test';
import { expect, test } from './browser-test';

const password = 'test-only password';
const refresh = '**/api/v1/auth/refresh';
const login = '**/api/v1/auth/login';
const me = '**/api/v1/auth/me';

async function fill(page: Page, username = 'browser-active', value = password) {
  await page.getByLabel('Username').fill(username);
  await page.locator('#password').fill(value);
}

async function signIn(page: Page) {
  await page.goto('/login');
  await fill(page);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

for (const viewport of [{ width: 360, height: 420 }, { width: 1440, height: 900 }]) {
  test(`renders a usable login at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Maruti Medilife' })).toBeVisible();
    await expect(page.getByLabel('Username')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  });
}

test('validates empty fields and toggles password visibility', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Enter your username.')).toBeVisible();
  await expect(page.getByText('Enter your password.')).toBeVisible();
  const input = page.locator('#password');
  await input.fill(password);
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(input).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(input).toHaveAttribute('type', 'password');
});

test('returns to requested route after login and restores a valid session on reload', async ({ page, context }) => {
  await page.goto('/orders/new?customer=example');
  await expect(page).toHaveURL(/\/login$/);
  await fill(page);
  await page.locator('#password').press('Enter');
  await expect(page).toHaveURL(/\/orders\/new\?customer=example$/);
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
  expect((await context.cookies()).find((cookie) => cookie.name === 'maruti-refresh')?.httpOnly).toBe(true);
  expect(await page.evaluate(() => document.cookie)).not.toContain('maruti-refresh');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
});

test('rejects wrong credentials and inactive accounts with the same message', async ({ page }) => {
  await page.goto('/login');
  for (const [username, value] of [['browser-active', 'incorrect'], ['browser-inactive', password]]) {
    await fill(page, username, value);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Invalid username or password.');
    await expect(page.locator('#password')).toHaveValue('');
  }
});

test('shows loading and submits one login request', async ({ page }) => {
  let requests = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route(login, async (route) => {
    requests += 1;
    await pending;
    await route.continue();
  });
  await page.goto('/login');
  await fill(page);
  await page.locator('#password').press('Enter');
  await expect(page.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
  await page.locator('#password').press('Enter');
  release();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  expect(requests).toBe(1);
});

test('deduplicates concurrent refresh and clears confirmed invalid sessions', async ({ page }) => {
  await signIn(page);
  await page.route(me, async (route) => {
    if (route.request().headers().authorization === 'Bearer expired-test-token') {
      await route.fulfill({ status: 401 });
    } else {
      await route.continue();
    }
  });
  let refreshes = 0;
  await page.route(refresh, async (route) => {
    refreshes += 1;
    await route.continue();
  });
  const requestProfile = (token: string) => page.evaluate(async (value) => {
    const module = '/src/lib/api/client.ts';
    const { api, setAccessToken } = await import(module);
    setAccessToken(value);
    const results = await Promise.allSettled([api.get('/auth/me'), api.get('/auth/me')]);
    return results.map(({ status }) => status);
  }, token);
  expect(await requestProfile('expired-test-token')).toEqual(['fulfilled', 'fulfilled']);
  expect(refreshes).toBe(1);
  await page.unroute(refresh);
  await page.route(refresh, (route) => route.fulfill({ status: 401 }));
  expect(await requestProfile('expired-test-token')).toEqual(['rejected', 'rejected']);
  await expect(page.getByText('Your session expired. Sign in again.')).toBeVisible();
});

test('logs out, clears query and catalog caches, and signs out other tabs', async ({ page, context }) => {
  await signIn(page);
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.evaluate(async () => {
    const queryModule = '/src/app/providers/query-client.ts';
    const cacheModule = '/src/lib/db/cache.ts';
    const { queryClient } = await import(queryModule);
    const { catalogCache } = await import(cacheModule);
    queryClient.setQueryData(['test-session-data'], 'cached');
    await catalogCache.companies.put({ id: 'test-company', name: 'Test company' });
  });
  let releaseLateResponse!: () => void;
  const holdResponse = new Promise<void>((resolve) => { releaseLateResponse = resolve; });
  await page.route(me, async (route) => {
    await holdResponse;
    await route.fulfill({ json: { data: 'stale session data' } });
  });
  const pendingRequest = page.waitForRequest((request) => request.url().endsWith('/auth/me'));
  const lateResult = page.evaluate(async () => {
    const module = '/src/lib/api/client.ts';
    const { api } = await import(module);
    return api.get('/auth/me').then(() => 'accepted', (error: { code?: string }) => error.code);
  });
  await pendingRequest;
  const revoked = page.waitForResponse((response) => response.url().endsWith('/auth/logout'));
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  expect((await revoked).status()).toBe(204);
  await expect(page.getByText('You are signed out.', { exact: true })).toBeVisible();
  await expect(other).toHaveURL(/\/login$/);
  releaseLateResponse();
  expect(await lateResult).toBe('SESSION_CHANGED');
  expect(await page.evaluate(async () => {
    const queryModule = '/src/app/providers/query-client.ts';
    const cacheModule = '/src/lib/db/cache.ts';
    const { queryClient } = await import(queryModule);
    const { catalogCache } = await import(cacheModule);
    return [Boolean(queryClient.getQueryData(['test-session-data'])), await catalogCache.companies.count()];
  })).toEqual([false, 0]);
  expect((await context.cookies()).some((cookie) => cookie.name === 'maruti-refresh')).toBe(false);
});

test('failed logout explains local sign-out and suppresses automatic restoration after reload', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/v1/auth/logout', (route) => route.abort('failed'));
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('Signed out on this device. Server sign-out could not be confirmed.')).toBeVisible();
  let refreshes = 0;
  await page.route(refresh, async (route) => {
    refreshes += 1;
    await route.continue();
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(refreshes).toBe(0);
});

test('offline login is disabled and backend failure leaves session verification retryable', async ({ page, context }) => {
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  await expect(page.getByText('Connect to the internet to sign in.')).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  await page.route(refresh, (route) => route.fulfill({ status: 503 }));
  await page.goto('/products');
  await expect(page.getByRole('heading', { name: 'Session unavailable' })).toBeVisible();
  await expect(page).toHaveURL(/\/products$/);
  await page.unroute(refresh);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test('rejects an external redirect embedded in history state', async ({ page }) => {
  await page.goto('/login');
  await page.evaluate(() => history.replaceState({ ...history.state, usr: { from: '//external.example/' } }, ''));
  await page.reload();
  await fill(page);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
});

test('returns safe messages for rate limiting and backend errors', async ({ page }) => {
  let status = 429;
  await page.route(login, (route) => route.fulfill({
    status,
    json: { error: { code: 'TEST_ERROR', message: 'Internal test detail' } },
  }));
  await page.goto('/login');
  await fill(page);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Too many sign-in attempts. Try again later.');
  status = 500;
  await fill(page);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Sign-in is unavailable. Try again.');
});
