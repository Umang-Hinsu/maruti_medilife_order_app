import { fileURLToPath, URL } from 'node:url';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)));
  const setting = (key: string, fallback: number, maximum: number) => {
    const value = Number(env[key]);
    return Number.isInteger(value) && value > 0 && value <= maximum ? value : fallback;
  };
  const configured = URL.parse(env.VITE_IMAGEKIT_URL_ENDPOINT ?? '');
  const endpoint = configured?.protocol === 'https:' && !configured.username && !configured.password
    && !configured.port && !configured.search && !configured.hash
    && /^\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]*$/.test(configured.pathname)
    && (configured.hostname !== 'ik.imagekit.io' || /^\/[A-Za-z0-9_-]+\/?$/.test(configured.pathname))
    ? configured.href.replace(/\/$/, '') + '/' : '';
  const imageCacheConfig = {
    endpoint,
    thumbnailLimit: setting('VITE_IMAGE_CACHE_THUMBNAIL_LIMIT', 1000, 5000),
    fullLimit: setting('VITE_IMAGE_CACHE_FULL_LIMIT', 500, 5000),
    maxAgeMs: setting('VITE_IMAGE_CACHE_MAX_AGE_DAYS', 180, 365) * 86_400_000,
  };
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'maruti-product-image-cache',
        apply: 'build',
        generateBundle() {
          const source = readFileSync(new URL('./worker/product-image-cache.js', import.meta.url), 'utf8');
          this.emitFile({ type: 'asset', fileName: 'product-image-cache.js',
            source: `const imageCacheConfig = ${JSON.stringify(imageCacheConfig)};\n${source}` });
        },
      },
      VitePWA({
        injectRegister: false,
        registerType: 'prompt',
        manifest: {
          name: 'Maruti Medilife',
          short_name: 'Maruti Medilife',
          description: 'Stock and order management application for Maruti Medilife',
          id: '/',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          lang: 'en-IN',
          theme_color: '#103f72',
          background_color: '#f5f9fd',
          icons: [192, 512].flatMap((size) => [
            { src: `/icons/icon-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any' as const },
            { src: `/icons/maskable-${size}.png`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'maskable' as const },
          ]),
        },
        includeAssets: ['icons/apple-touch-icon.png', 'icons/favicon.ico'],
        workbox: {
          importScripts: ['/pwa-clients.js', '/product-image-cache.js'],
          skipWaiting: false,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          globPatterns: ['index.html', 'assets/**/*.{js,css,png,jpg,jpeg,webp,svg,woff,woff2}'],
          navigateFallbackAllowlist: [
            /^\/(?:\?|$)/,
            /^\/(?:login|products(?:\/[^/?.]+)?|customers|billing|stock-import|sync|orders(?:\/[^/?.]+(?:\/(?:edit|invoice))?)?)\/?(?:\?|$)/,
          ],
          runtimeCaching: [],
        },
      }),
    ],
    build: {
      rolldownOptions: {
        output: { codeSplitting: { groups: [{ name: 'cache-vendors', test: /node_modules\/(dexie|zod)\// }] } },
      },
    },
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: {
      port: 5173,
      strictPort: true,
      proxy: { '/api/v1': { target: 'http://localhost:3000', changeOrigin: true } },
    },
  };
});
