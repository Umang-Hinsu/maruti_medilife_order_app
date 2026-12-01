import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer, preview } from 'vite';

export default async function setup() {
  process.env.NODE_ENV = 'test';
  process.env.VERCEL = '0';
  process.env.VITE_API_BASE_URL = '/api/v1';
  process.env.VITE_PRODUCT_IMAGE_BASE_URL = '/product-images/';
  // Load Sharp's CommonJS dependency graph before Playwright imports the ESM fixture.
  createRequire(new URL('../../backend/package.json', import.meta.url))('sharp');
  const { startAuthBrowserServer } = await import('../../backend/tests/support/auth-browser-server.mjs');
  const stopBackend = await startAuthBrowserServer();
  let frontend;
  let stopImages;
  try {
    const configFile = fileURLToPath(new URL('./vite.config.ts', import.meta.url));
    if (process.env.MARUTI_PWA_PREVIEW === '1') {
      if (process.env.MARUTI_IMAGE_CACHE_TEST === '1') {
        const { startImageFixture } = await import('./image-fixture.mjs');
        stopImages = await startImageFixture();
      }
      const worker = await readFile(new URL('../dist/sw.js', import.meta.url), 'utf8');
      let version = 0;
      const { httpServer } = await preview({
        configFile,
        preview: { port: 5301, strictPort: true },
        plugins: [{
          name: 'pwa-test-release',
          configurePreviewServer(server) {
            server.middlewares.use((request, response, next) => {
              if (request.url === '/__test-publish-worker' && request.method === 'POST') {
                version++;
                response.writeHead(204).end();
              } else if (request.url === '/sw.js') {
                response.writeHead(200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-cache' });
                response.end(worker + '\n// Preview fixture release ' + version);
              } else next();
            });
          },
        }],
      });
      frontend = { close: () => new Promise((resolve, reject) =>
        httpServer.close((error) => error ? reject(error) : resolve())) };
    } else {
      frontend = await createServer({ configFile });
      await frontend.listen();
    }
  } catch (error) {
    await frontend?.close();
    await stopImages?.();
    await stopBackend();
    throw error;
  }
  return async () => {
    await frontend.close();
    await stopImages?.();
    await stopBackend();
  };
}
