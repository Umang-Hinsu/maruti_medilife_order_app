import { configuredImageEndpoint, productVariantUrl, type ImageReference } from '@/features/inventory/presentation';

export const imageCaches = ['maruti-product-thumbnails-v1', 'maruti-product-full-images-v1'] as const;
export const storedAtHeader = 'x-maruti-image-stored';
export const bytesHeader = 'x-maruti-image-bytes';

export function cacheableVariant(reference: ImageReference, fullSize = false) {
  if (!reference.imageUrl || !configuredImageEndpoint) return;
  return productVariantUrl(reference, fullSize);
}

export function imageCacheMessage<T>(type: string, data: object = {}, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = navigator.serviceWorker?.controller;
    if (!worker || signal?.aborted) return reject(new Error('Image cache is unavailable.'));
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => finish(() => reject(new Error('Image cache did not respond.'))),
      type === 'MARUTI_IMAGE_PREFETCH' ? 35_000 : 2500);
    const abort = () => finish(() => reject(new DOMException('Download cancelled', 'AbortError')));
    function finish(action: () => void) {
      window.clearTimeout(timeout);
      channel.port1.close();
      signal?.removeEventListener('abort', abort);
      action();
    }
    signal?.addEventListener('abort', abort, { once: true });
    channel.port1.onmessage = (event: MessageEvent<T>) => finish(() => resolve(event.data));
    try { worker.postMessage({ type, ...data }, [channel.port2]); }
    catch (error) { finish(() => reject(error)); }
  });
}

export async function clearProductImageCaches() {
  const result = await imageCacheMessage<boolean>('MARUTI_IMAGE_CLEAR').catch(() => false);
  if (result) return;
  if ('caches' in window) await Promise.all(imageCaches.map((name) => caches.delete(name)));
}

export function invalidateProductImages(references: ImageReference[]) {
  const urls = [...new Set(references.flatMap((reference) =>
    [cacheableVariant(reference), cacheableVariant(reference, true)].filter((url) => url !== undefined)))];
  if (!urls.length) return Promise.resolve();
  const batches = Array.from({ length: Math.ceil(urls.length / 1000) }, (_, index) => urls.slice(index * 1000, (index + 1) * 1000));
  return Promise.all(batches.map((batch) => imageCacheMessage<boolean>('MARUTI_IMAGE_INVALIDATE', { urls: batch })
    .catch(() => false))).then(async (answers) => {
    if (answers.every(Boolean) || !('caches' in window)) return;
    for (const name of imageCaches) {
      if (!await caches.has(name)) continue;
      const cache = await caches.open(name);
      await Promise.all(urls.map((url) => cache.delete(url)));
    }
  });
}
