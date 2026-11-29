import { createHash } from 'node:crypto';
import { test as base } from '@playwright/test';

export { expect } from '@playwright/test';

export const test = base.extend({
  context: async ({ context }, use, info) => {
    const address = createHash('sha256').update(info.testId).digest('hex');
    await context.setExtraHTTPHeaders({
      'X-Forwarded-For': `fd00::${address.slice(0, 4)}:${address.slice(4, 8)}`,
    });
    await use(context);
  },
});
