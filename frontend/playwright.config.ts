import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  globalSetup: './tests/setup.mjs',
  workers: 1,
  use: {
    baseURL: 'http://localhost:5301',
    channel: process.env.MARUTI_BROWSER_CHANNEL || undefined,
  },
});
