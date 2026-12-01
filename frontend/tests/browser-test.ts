import { createHash } from 'node:crypto';
import { expect, test as base, type Page } from '@playwright/test';

export { expect };

export async function waitForDataSync(page: Page) {
  await expect.poll(() => page.evaluate(async () => {
    const module = '/src/lib/sync/service.ts';
    const { useCacheSync } = await import(module) as typeof import('../src/lib/sync/service');
    const state = useCacheSync.getState();
    return state.status === 'current' && !state.refreshing;
  })).toBe(true);
}

export const test = base.extend({
  context: async ({ context }, use, info) => {
    const address = createHash('sha256').update(info.testId).digest('hex');
    await context.setExtraHTTPHeaders({
      'X-Forwarded-For': `fd00::${address.slice(0, 4)}:${address.slice(4, 8)}`,
    });
    await use(context);
  },
});
