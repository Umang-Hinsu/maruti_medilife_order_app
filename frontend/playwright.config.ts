import { defineConfig } from '@playwright/test';
import { imageFixtureBrowserArgs } from './tests/image-test-options';

export default defineConfig({
  testDir: './tests',
  globalSetup: './tests/setup.mjs',
  workers: 1,
  use: {
    baseURL: 'http://localhost:5301',
    channel: process.env.MARUTI_BROWSER_CHANNEL || undefined,
    launchOptions: process.env.MARUTI_IMAGE_CACHE_TEST === '1' ? {
      args: imageFixtureBrowserArgs,
    } : undefined,
  },
});
