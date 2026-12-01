import { z } from 'zod';

const imageKitSchema = z.object({
  IMAGEKIT_PRIVATE_KEY: z.string().trim().regex(/^private_[A-Za-z0-9_-]+$/),
  IMAGEKIT_PUBLIC_KEY: z.string().trim().regex(/^public_[A-Za-z0-9_-]+$/).optional(),
  IMAGEKIT_URL_ENDPOINT: z.string().trim().url().refine((input) => {
    const url = URL.parse(input);
    return url !== null && url.protocol === 'https:' && /^https:\/\//i.test(input) && !url.username && !url.password && !url.port
      && /^[A-Za-z0-9._/-]*$/.test(url.pathname) && !url.search && !url.hash
      && !/[?#%\\]/.test(input) && !input.split('/').some((segment) => segment === '.' || segment === '..')
      && (!url.pathname.slice(1).includes('//'))
      && (url.hostname !== 'ik.imagekit.io' || /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname));
  }),
  IMAGEKIT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(15000).default(8000),
});

export type ImageKitConfig = {
  privateKey: string;
  urlEndpoint: string;
  timeoutMs: number;
};

export function parseImageKitConfig(source: Record<string, string | undefined>): ImageKitConfig | undefined {
  const result = imageKitSchema.safeParse(source);
  if (!result.success) return;
  const value = result.data;
  return {
    privateKey: value.IMAGEKIT_PRIVATE_KEY,
    urlEndpoint: new URL(value.IMAGEKIT_URL_ENDPOINT).href.replace(/\/$/, ''),
    timeoutMs: value.IMAGEKIT_TIMEOUT_MS,
  };
}
