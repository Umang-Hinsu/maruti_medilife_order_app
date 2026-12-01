import type { Page } from '@playwright/test';
import { expect, test, waitForDataSync } from './browser-test';

async function signIn(page: Page) {
  await page.goto('/login');
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await waitForDataSync(page);
  await expect(page.locator('.statistic-value').first()).toHaveText('2');
}

const desktopNav = (page: Page) => page.getByRole('navigation', { name: 'Desktop navigation' });
const mobileNav = (page: Page) => page.getByRole('navigation', { name: 'Mobile navigation' });

test('desktop and mobile shells stay usable across all target widths', async ({ page }, info) => {
  await signIn(page);
  await page.evaluate(() => { document.querySelector('.app-shell')?.setAttribute('data-test-mount', 'original'); });
  for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    if (width < 1024) {
      await expect(mobileNav(page)).toBeVisible();
      await expect(desktopNav(page)).toBeHidden();
    } else {
      await expect(desktopNav(page)).toBeVisible();
      await expect(mobileNav(page)).toBeHidden();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.locator('[data-test-mount="original"]')).toBeAttached();
    if (width === 390 || width === 1440) {
      await page.screenshot({ path: info.outputPath(`layout-${width}.png`) });
    }
  }
  await expect(page.locator('.statistic-label')).toHaveText(['Total Bills', 'Pending Billing', 'Billed']);
  await expect(page.getByText('Recent orders')).toHaveCount(0);
});

test('all business screens fit the audit viewport widths', async ({ page }) => {
  await signIn(page);
  await page.goto('/orders');
  const detail = await page.getByRole('link', { name: 'ORD-FIXTURE-PENDING', exact: true }).getAttribute('href');
  expect(detail).toMatch(/^\/orders\//);
  for (const route of ['/', '/products', '/customers', '/orders', '/orders/new',
    detail!, detail + '/edit', detail + '/invoice', '/billing', '/stock-import', '/sync', '/login']) {
    if (route === '/login') {
      await page.getByRole('button', { name: 'Account', exact: true }).click();
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page).toHaveURL(/\/login$/);
    } else {
      await page.goto(route);
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expect(page.locator('.cache-sync')).toHaveCount(0);
    }
    for (const width of [320, 360, 390, 430, 768, 1024, 1366, 1920]) {
      await page.setViewportSize({ width, height: 840 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${route} at ${width}px`).toBe(width);
    }
  }
});

test('desktop navigation uses history, active links and a persistent shell and only the two order list requests', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/')) requests.push(request.url());
  });
  await page.evaluate(() => { document.querySelector('.app-shell')?.setAttribute('data-test-mount', 'original'); });
  for (const label of ['Products', 'Customers', 'Orders', 'Billing', 'Data synchronization', 'Stock import']) {
    const link = desktopNav(page).getByRole('link', { name: label, exact: true });
    await link.click();
    await expect(page.getByRole('heading', { name: label })).toBeVisible();
    await expect(link).toHaveAttribute('aria-current', 'page');
  }
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Data synchronization' })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Stock import' })).toBeVisible();
  await expect(page.locator('[data-test-mount="original"]')).toBeAttached();
  const listRequests = requests.map((url) => new URL(url));
  expect(listRequests.map((url) => url.pathname)).toEqual(['/api/v1/orders', '/api/v1/orders']);
  expect(listRequests.map((url) => url.searchParams.get('status'))).toEqual([null, 'PENDING_BILLING']);
});

test('mobile navigates through More, highlights nested orders and signs out', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto('/orders/example/edit');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.getByLabel('Username').fill('browser-active');
  await page.locator('#password').fill('test-only password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Edit order' })).toBeVisible();
  await expect(mobileNav(page).getByRole('link', { name: 'Orders' })).toHaveAttribute('aria-current', 'page');
  await mobileNav(page).getByRole('button', { name: 'More' }).click();
  await page.getByRole('navigation', { name: 'More features' }).getByRole('link', { name: 'Billing' }).click();
  await expect(page.getByRole('heading', { name: 'Billing' })).toBeVisible();
  await expect(mobileNav(page).getByRole('button', { name: 'More, current section' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Edit order' })).toBeVisible();
  await page.getByRole('button', { name: 'Account' }).click();
  await expect(page.locator('#account-panel')).toContainText('browser-active');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('navigation')).toHaveCount(0);
});

test('mobile safe area reserves room for scrolling and short-height forms', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await signIn(page);
  await page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('.app-shell')!;
    shell.style.setProperty('--safe-bottom', '30px');
    shell.style.setProperty('--safe-left', '12px');
    const main = document.querySelector('main')!;
    const longText = document.createElement('div');
    longText.style.height = '1500px';
    longText.textContent = 'a'.repeat(500);
    main.append(longText);
    const input = document.createElement('input');
    input.setAttribute('aria-label', 'Test input');
    main.append(input);
    window.scrollTo(0, document.body.scrollHeight);
  });
  expect(await mobileNav(page).evaluate((nav) => getComputedStyle(nav).paddingBottom)).toBe('30px');
  const input = await page.getByLabel('Test input').boundingBox();
  const nav = await mobileNav(page).boundingBox();
  expect(input!.y + input!.height).toBeLessThanOrEqual(nav!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.setViewportSize({ width: 320, height: 400 });
  await expect(mobileNav(page)).toBeVisible();
  await page.getByLabel('Test input').focus();
  await expect(mobileNav(page)).toBeHidden();
  await expect(page.getByLabel('Test input')).toBeInViewport();
});

test('keyboard navigation exposes visible focus and native popover dismissal', async ({ page }) => {
  await signIn(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  expect(await skip.evaluate((link) => getComputedStyle(link).outlineStyle)).toBe('solid');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  const account = page.getByRole('button', { name: 'Account' });
  await account.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeHidden();
});

test('connectivity warning leaves navigation usable and recovers after a real API failure', async ({ page, context }) => {
  await signIn(page);
  await context.setOffline(true);
  await expect(page.getByText('Device is offline.', { exact: false })).toBeVisible();
  await context.setOffline(false);
  await waitForDataSync(page);
  await page.route('**/api/v1/health', (route) => route.abort('failed'));
  await page.evaluate(async () => {
    const module = '/src/lib/api/client.ts';
    const { api } = await import(module);
    await api.get('/health').catch(() => undefined);
  });
  await expect(page.getByText('The API could not be reached.', { exact: false })).toBeVisible();
  await desktopNav(page).getByRole('link', { name: 'Products' }).click();
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible();
  await page.unroute('**/api/v1/health');
  await page.getByRole('button', { name: 'Check connection' }).click();
  await expect(page.getByRole('complementary', { name: 'Connectivity' })).toBeHidden();
});

test('confirmation dialog announces its title and supports keyboard cancellation and confirmation', async ({ page }) => {
  await signIn(page);
  await page.evaluate(async () => {
    const module = '/tests/ui-fixture.tsx';
    const { mountDialog } = await import(module);
    const container = document.createElement('div');
    container.id = 'dialog-fixture';
    document.querySelector('main')!.append(container);
    mountDialog(container);
  });
  const trigger = page.getByRole('button', { name: 'Review action' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Confirm action' });
  await expect(dialog).toHaveAccessibleDescription('Apply the change?');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator('#dialog-fixture')).toHaveAttribute('data-confirmed', 'true');
});
