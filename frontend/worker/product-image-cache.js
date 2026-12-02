/* global imageCacheConfig */
(() => {
  const { endpoint: configuredEndpoint, thumbnailLimit, fullLimit, maxAgeMs } = imageCacheConfig;
  const endpoint = configuredEndpoint && new URL(configuredEndpoint).origin !== self.location.origin ? configuredEndpoint : '';
  const names = ['maruti-product-thumbnails-v1', 'maruti-product-full-images-v1'];
  const limits = [thumbnailLimit, fullLimit];
  const stamp = 'x-maruti-image-stored';
  const size = 'x-maruti-image-bytes';
  const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
  const variant = new RegExp(`^maruti-medilife(?:-test)?/products/${uuid}/${uuid}\\.webp\\?tr=w-(120|1200),h-\\1,c-at_max,f-webp&v=[1-9][0-9]{0,18}$`);
  const pending = new Map();
  const obsolete = new Set();
  let writes = Promise.resolve();

  function index(url) {
    const match = endpoint && typeof url === 'string' && url.startsWith(endpoint) && variant.exec(url.slice(endpoint.length));
    return match ? Number(match[1] === '1200') : -1;
  }

  function write(action) {
    const result = writes.then(action);
    writes = result.catch(() => {});
    return result;
  }

  async function announce(obsoleteUrls, cleared = false) {
    const windows = await self.clients.matchAll({ type: 'window' });
    for (const window of windows) window.postMessage({ type: 'MARUTI_IMAGE_CACHE_CHANGED', obsoleteUrls, cleared });
  }

  async function trim(cache, limit) {
    const keys = await cache.keys();
    for (let i = 0; i < keys.length; i++) {
      if (i >= keys.length - limit) {
        const entry = await cache.match(keys[i]);
        if (entry && Date.now() - Number(entry.headers.get(stamp)) < maxAgeMs) break;
      }
      await cache.delete(keys[i]);
    }
  }

  async function checkedBody(response, kind) {
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (response.type !== 'cors' || response.status !== 200 || response.redirected || type !== 'image/webp'
        || /(?:private|no-store|no-cache)/i.test(response.headers.get('cache-control') || '')
        || response.headers.has('content-range') || !response.body || typeof createImageBitmap !== 'function') return;
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 2_000_000) {
          void reader.cancel();
          return;
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const body = new Blob(chunks, { type });
    const header = new DataView(await body.slice(0, 12).arrayBuffer());
    if (header.byteLength !== 12 || header.getUint32(0) !== 0x52494646
        || header.getUint32(4, true) !== length - 8 || header.getUint32(8) !== 0x57454250) return;
    const bitmap = await createImageBitmap(body);
    const bound = kind ? 1200 : 120;
    const fits = bitmap.width <= bound && bitmap.height <= bound;
    bitmap.close();
    return fits ? body : undefined;
  }

  async function load(url, kind, job) {
    await writes;
    if (job.controller.signal.aborted || obsolete.has(url)) return { response: Response.error() };
    try {
      const hit = await (await caches.open(names[kind])).match(url);
      if (hit && Date.now() - Number(hit.headers.get(stamp)) < maxAgeMs && !job.controller.signal.aborted) {
        return { response: hit, stored: true };
      }
    } catch { /* Continue with delivery if Cache Storage is unavailable. */ }
    const response = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer', signal: job.controller.signal });
    let body;
    try { body = await checkedBody(response.clone(), kind); } catch { /* Display the network response where possible. */ }
    if (!body || job.controller.signal.aborted || obsolete.has(url)) return { response };
    const headers = { 'Content-Type': body.type, 'Cache-Control': 'no-store',
      [stamp]: String(Date.now()), [size]: String(body.size) };
    const image = new Response(body, { headers });
    const stored = await write(async () => {
      if (job.controller.signal.aborted || obsolete.has(url)) return false;
      const cache = await caches.open(names[kind]);
      await cache.put(url, image.clone());
      await trim(cache, limits[kind]);
      await announce();
      return true;
    }).catch(() => false);
    return { response: image, stored };
  }

  function request(url, kind, subscriber) {
    let job = pending.get(url);
    if (!job || job.controller.signal.aborted) {
      job = { controller: new AbortController(), subscribers: new Set() };
      pending.set(url, job);
      const active = job;
      const timeout = setTimeout(() => active.controller.abort(), 25_000);
      job.result = load(url, kind, job).catch(() => ({ response: Response.error() })).finally(() => {
        clearTimeout(timeout);
        if (pending.get(url) === active) pending.delete(url);
      });
    }
    job.subscribers.add(subscriber);
    return job.result;
  }

  self.addEventListener('fetch', (event) => {
    const req = event.request;
    const kind = index(req.url);
    if (kind < 0 || req.method !== 'GET' || req.destination !== 'image' || req.mode !== 'cors'
      || req.credentials === 'include' || req.headers.has('authorization') || req.headers.has('range')) return;
    event.respondWith(request(req.url, kind, event).then(({ response }) => response.clone()));
  });

  self.addEventListener('message', (event) => {
    const reply = event.ports[0];
    const data = event.data;
    if (!event.source?.url || new URL(event.source.url).origin !== self.location.origin || !reply) return;
    if (data?.type === 'MARUTI_IMAGE_CACHE_CONFIG') {
      reply.postMessage({ enabled: Boolean(endpoint) && typeof createImageBitmap === 'function', maxAgeMs });
      return;
    }
    if (data?.type === 'MARUTI_IMAGE_PREFETCH' && index(data.url) === 0 && typeof data.id === 'string' && data.id.length <= 36) {
      event.waitUntil(request(data.url, 0, event.source.id + data.id).then(({ response, stored }) => {
        reply.postMessage({ stored: Boolean(stored), status: response.status });
      }));
      return;
    }
    if (data?.type === 'MARUTI_IMAGE_CANCEL' && typeof data.id === 'string') {
      for (const job of pending.values()) {
        if (job.subscribers.delete(event.source.id + data.id) && !job.subscribers.size) job.controller.abort();
      }
      reply.postMessage(true);
      return;
    }
    const clear = data?.type === 'MARUTI_IMAGE_CLEAR';
    const invalidate = data?.type === 'MARUTI_IMAGE_INVALIDATE' && Array.isArray(data.urls)
      && data.urls.length <= 1000 && data.urls.every((url) => index(url) >= 0);
    if (!clear && !invalidate) return;
    if (invalidate) for (const url of data.urls) {
      obsolete.add(url);
      pending.get(url)?.controller.abort();
    }
    if (clear) for (const job of pending.values()) job.controller.abort();
    event.waitUntil(write(async () => {
      if (clear) await Promise.all(names.map((name) => caches.delete(name)));
      else await Promise.all(data.urls.map(async (url) => (await caches.open(names[index(url)])).delete(url)));
      await announce(invalidate ? data.urls : undefined, clear);
      reply.postMessage(true);
    }).catch(() => reply.postMessage(false)));
  });
})();
