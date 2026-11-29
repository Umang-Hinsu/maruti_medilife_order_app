import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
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
        importScripts: ['/pwa-clients.js'],
        skipWaiting: false,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['index.html', 'assets/**/*.{js,css,png,jpg,jpeg,webp,svg,woff,woff2}'],
        navigateFallbackAllowlist: [
          /^\/(?:\?|$)/,
          /^\/(?:login|products|customers|billing|stock-import|orders(?:\/[^/?.]+(?:\/(?:edit|invoice))?)?)\/?(?:\?|$)/,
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
});
