import { mergeConfig } from 'vite';
import config from '../vite.config.ts';

export default (env: Parameters<typeof config>[0]) => mergeConfig(config(env), {
  server: {
    port: 5301,
    proxy: { '/api/v1': { target: 'http://127.0.0.1:5300', changeOrigin: true } },
  },
});
