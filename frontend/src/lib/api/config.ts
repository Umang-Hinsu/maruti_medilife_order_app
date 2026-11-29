import { z } from 'zod';

const apiBaseSchema = z.string().refine((value) => {
  if (value === '/api/v1') return true;
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  const validProtocol = url.protocol === 'https:' || (import.meta.env.DEV && url.protocol === 'http:');
  return validProtocol && !url.username && !url.password && !url.search && !url.hash
    && url.pathname.endsWith('/api/v1');
});

const value = import.meta.env.VITE_API_BASE_URL as string | undefined;
const config = apiBaseSchema.safeParse(value?.trim() || '/api/v1');
if (!config.success) {
  throw new Error('VITE_API_BASE_URL must be /api/v1 or an HTTP(S) API URL ending in /api/v1.');
}
export const apiBaseUrl = config.data;
