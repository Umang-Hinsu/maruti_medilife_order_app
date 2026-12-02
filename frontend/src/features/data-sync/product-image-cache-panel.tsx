import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ConfirmationPrompt } from '@/components/ui/confirmation-dialog';
import { useConnectivity } from '@/hooks/use-connectivity';
import { bytesHeader, cacheableVariant, clearProductImageCaches, imageCacheMessage, imageCaches, storedAtHeader } from '@/lib/pwa/image-cache';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { listCachedProducts } from '@/lib/sync/repository';
import { useAuth } from '@/stores/auth';

type Stats = { total: number; cached: number; missing: string[]; full: number; bytes: number };
type Progress = { total: number; saved: number; failed: number };
const concurrencyValue = Number(import.meta.env.VITE_IMAGE_DOWNLOAD_CONCURRENCY);
const concurrency = Number.isInteger(concurrencyValue) && concurrencyValue >= 1 && concurrencyValue <= 8 ? concurrencyValue : 4;

async function inspect(maxAgeMs: number): Promise<Stats | undefined> {
  const result = await listCachedProducts();
  if (!result.available) return;
  const thumbs = result.data.map((product) => cacheableVariant(product)).filter((url) => url !== undefined);
  const available = new Set<string>();
  let full = 0;
  let bytes = 0;
  for (const name of imageCaches) {
    if (!await caches.has(name)) continue;
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const entry = await cache.match(request);
      const stored = Number(entry?.headers.get(storedAtHeader));
      if (!entry || !stored || Date.now() - stored >= maxAgeMs) continue;
      bytes += Number(entry.headers.get(bytesHeader)) || 0;
      if (name === imageCaches[0]) available.add(request.url);
      else full++;
    }
  }
  const missing = thumbs.filter((url) => !available.has(url));
  return { total: thumbs.length, cached: thumbs.length - missing.length, missing, full, bytes };
}

export function ProductImageCachePanel({ revision }: { revision?: string }) {
  const owner = useAuth((state) => state.user?.id);
  const { browserOnline } = useConnectivity();
  const [stats, setStats] = useState<Stats>();
  const [version, update] = useState(0);
  const [supported, setSupported] = useState<boolean>();
  const [progress, setProgress] = useState<Progress>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [storage, setStorage] = useState<{ used?: number; quota?: number; persistent?: boolean; requested?: boolean }>();
  const download = useRef<AbortController>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  usePwaUpdateGuard(busy);

  useEffect(() => {
    const worker = navigator.serviceWorker;
    if (!worker) return;
    let debounce: number | undefined;
    const change = (event: MessageEvent) => {
      if (event.data?.type !== 'MARUTI_IMAGE_CACHE_CHANGED') return;
      if (event.data.cleared) download.current?.abort();
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => update((value) => value + 1), 200);
    };
    const controlled = () => update((value) => value + 1);
    worker.addEventListener('message', change);
    worker.addEventListener('controllerchange', controlled);
    return () => {
      window.clearTimeout(debounce);
      worker.removeEventListener('message', change);
      worker.removeEventListener('controllerchange', controlled);
    };
  }, []);
  useEffect(() => () => download.current?.abort(), [owner]);
  useEffect(() => { if (!browserOnline) download.current?.abort(); }, [browserOnline]);
  useEffect(() => {
    if (!supported || busy || !navigator.storage) return;
    let active = true;
    void (async () => {
      const estimate = await navigator.storage.estimate?.().catch(() => undefined);
      const persistent = await navigator.storage.persisted?.().catch(() => undefined);
      const requested = localStorage.getItem('maruti-medilife:image-storage-requested') === '1';
      if (active) setStorage({ used: estimate?.usage, quota: estimate?.quota, persistent, requested });
    })().catch(() => {});
    return () => { active = false; };
  }, [supported, busy]);

  async function requestPersistence() {
    if (!navigator.storage?.persist || storage?.requested) return;
    setStorage((current) => ({ ...current, requested: true }));
    try { localStorage.setItem('maruti-medilife:image-storage-requested', '1'); } catch { /* Continue for this visit. */ }
    const persistent = await navigator.storage.persist().catch(() => false);
    setStorage((current) => ({ ...current, persistent }));
    setNotice(persistent ? 'The browser granted persistent storage.' : 'The browser did not grant persistent storage.');
  }

  useEffect(() => {
    if (busy || !owner) return;
    let active = true;
    void (async () => {
      const config = await imageCacheMessage<{ enabled: boolean; maxAgeMs: number }>('MARUTI_IMAGE_CACHE_CONFIG');
      const next = config.enabled && 'caches' in window ? await inspect(config.maxAgeMs) : undefined;
      if (active) { setSupported(config.enabled && 'caches' in window); setStats(next); }
    })().catch(() => { if (active) { setSupported(false); setStats(undefined); } });
    return () => { active = false; };
  }, [busy, owner, revision, version]);

  async function prepare() {
    if (!stats?.missing.length || download.current || busy || !browserOnline) return;
    const controller = new AbortController();
    const { signal } = controller;
    download.current = controller;
    setBusy(true);
    setNotice('');
    const latest = await imageCacheMessage<{ maxAgeMs: number }>('MARUTI_IMAGE_CACHE_CONFIG', {}, signal)
      .then(({ maxAgeMs }) => inspect(maxAgeMs)).catch(() => undefined);
    const missing = [...new Set(latest?.missing ?? [])];
    if (signal.aborted || !missing.length) {
      download.current = null;
      if (useAuth.getState().user?.id !== owner) return;
      setBusy(false);
      setProgress(undefined);
      setNotice(signal.aborted ? 'Download stopped.' : latest ? 'All current thumbnails are saved.' : 'Could not check the image cache.');
      return;
    }
    const status: Progress = { total: missing.length, saved: 0, failed: 0 };
    setProgress({ ...status });
    let index = 0;
    let limited = false;
    await Promise.all(Array.from({ length: Math.min(concurrency, missing.length) }, async () => {
      while (!signal.aborted && !limited && index < missing.length) {
        const url = missing[index++];
        const id = crypto.randomUUID();
        const stop = () => { void imageCacheMessage('MARUTI_IMAGE_CANCEL', { id }).catch(() => {}); };
        signal.addEventListener('abort', stop, { once: true });
        try {
          const result = await imageCacheMessage<{ stored: boolean; status: number }>('MARUTI_IMAGE_PREFETCH', { url, id }, signal);
          if (result.stored) status.saved++;
          else status.failed++;
          if (result.status === 429) limited = true;
        } catch {
          if (!signal.aborted) status.failed++;
        } finally { signal.removeEventListener('abort', stop); }
        if (!signal.aborted) setProgress({ ...status });
      }
    }));
    download.current = null;
    if (useAuth.getState().user?.id !== owner) return;
    setBusy(false);
    setProgress({ ...status });
    setNotice(signal.aborted ? 'Download stopped. Saved thumbnails are available.' : limited
      ? 'The image server is busy. Try the remaining thumbnails later.' : status.failed
        ? 'Some thumbnails could not be saved. Retry the missing thumbnails.' : 'Thumbnail download complete.');
  }

  async function clear() {
    setBusy(true);
    setNotice('');
    setProgress(undefined);
    try { await clearProductImageCaches(); setNotice('Downloaded product images cleared.'); }
    catch { setNotice('Downloaded product images could not be cleared.'); }
    finally { setBusy(false); }
  }

  const cached = stats?.cached ?? 0;
  const done = progress ? progress.saved + progress.failed : 0;
  return <section className="sync-panel sync-images" aria-labelledby="sync-images-title">
    <h2 id="sync-images-title">Product images</h2>
    {supported === false && <p>Image storage is unavailable in this session.</p>}
    {supported && !stats && <p>Synchronize inventory to check downloaded images.</p>}
    {stats && <>
      <dl>
        <div><dt>Active products with managed images</dt><dd>{stats.total}</dd></div>
        <div><dt>Current thumbnails available</dt><dd>{cached} of {stats.total}</dd></div>
        <div><dt>Missing thumbnails</dt><dd>{stats.missing.length}</dd></div>
        <div><dt>Full-size images saved</dt><dd>{stats.full}</dd></div>
        <div><dt>Saved image data</dt><dd>{(stats.bytes / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} KB</dd></div>
      </dl>
      <progress aria-label="Current thumbnails available" value={cached} max={Math.max(stats.total, 1)} />
    </>}
    {progress && <div role="status">
      <p>{progress.total} requested · {progress.saved} saved · {progress.failed} failed · {progress.total - done} remaining · {Math.round(100 * done / progress.total)}%</p>
      <progress aria-label="Thumbnail download progress" max={progress.total} value={done} />
    </div>}
    {notice && <p role="status">{notice}</p>}
    {storage?.used !== undefined && storage.quota !== undefined && <p>
      Estimated site storage {(storage.used / 1_000_000).toFixed(1)} MB of {(storage.quota / 1_000_000).toFixed(0)} MB
    </p>}
    <div className="sync-image-actions">
      <Button className="sync-refresh" disabled={!stats?.missing.length || !browserOnline || busy} onClick={() => void prepare()}>Download missing thumbnails</Button>
      {busy && progress && <Button onClick={() => download.current?.abort()}>Cancel download</Button>}
      <Button disabled={!supported || busy} onClick={() => {
        if (confirmation.current) { confirmation.current.returnValue = ''; confirmation.current.showModal(); }
      }}>Clear image cache</Button>
      {supported && storage?.persistent === false && !storage.requested && typeof navigator.storage?.persist === 'function'
        && <Button disabled={busy} onClick={() => void requestPersistence()}>Request persistent storage</Button>}
    </div>
    <ConfirmationPrompt ref={confirmation} title="Clear downloaded product images?"
      message="This removes downloaded product images from this device. Images in ImageKit stay available and will download again when needed. Inventory, customers and orders are unaffected."
      confirmLabel="Clear downloaded images" onConfirm={() => void clear()} />
  </section>;
}
