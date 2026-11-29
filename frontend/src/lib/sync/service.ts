import { create } from 'zustand';
import { claimCatalogCache, type CacheScope, type Dataset } from '@/lib/db/cache';
import { useAuth } from '@/stores/auth';
import { useConnectivityStore } from '@/stores/connectivity';
import { fetchSyncVersions } from './versions';
import { synchronizeSnapshot } from './snapshots';
import { datasets, scoped, validMetadata, type SyncContext } from './storage';

type CacheStatus = 'initializing' | 'syncing' | 'current' | 'stale' | 'failed' | 'unavailable';
interface SyncState {
  status: CacheStatus;
  inventorySyncedAt?: string;
  customersSyncedAt?: string;
}

export const useCacheSync = create<SyncState>(() => ({ status: 'initializing' }));
const freshness = Number(import.meta.env.VITE_CACHE_FRESHNESS_MS ?? 300_000);
const freshnessMs = Number.isFinite(freshness) && freshness > 0 ? freshness : 300_000;

let active: { userId: string; controller: AbortController; scope?: CacheScope } | undefined;
let inFlight: Promise<void> | undefined;
let lastChecked = 0;

export function currentSyncScope(): SyncContext | undefined {
  if (!active?.scope || active.controller.signal.aborted || useAuth.getState().user?.id !== active.userId) return;
  return { ...active.scope, signal: active.controller.signal };
}

export function stopCacheSync() {
  const scope = active?.scope;
  active?.controller.abort();
  active = undefined;
  inFlight = undefined;
  lastChecked = 0;
  useCacheSync.setState({ status: 'initializing' }, true);
  return scope;
}

export function refreshCaches() {
  const session = active;
  if (!session || useAuth.getState().user?.id !== session.userId) return Promise.resolve();
  if (inFlight) return inFlight;
  const signal = session.controller.signal;
  const publish = (state: SyncState) => {
    if (active === session && !signal.aborted) useCacheSync.setState(state, true);
  };
  const run = async () => {
    let scope: SyncContext | undefined;
    try {
      session.scope ??= await claimCatalogCache(session.userId, signal);
      signal.throwIfAborted();
      scope = { ...session.scope, signal };
      const cached = await readTimes(scope);
      if (!navigator.onLine) {
        publish({ ...cached, status: cached.inventorySyncedAt || cached.customersSyncedAt ? 'stale' : 'failed' });
        return;
      }
      publish({ ...cached, status: cached.inventorySyncedAt && cached.customersSyncedAt ? 'syncing' : 'initializing' });
      const version = await fetchSyncVersions(signal);
      const targets = { inventory: version.inventoryRevision, customers: version.customerRevision };
      const results = await Promise.allSettled(datasets.map((key) => synchronizeSnapshot(key, targets[key], scope!)));
      const times = await readTimes(scope);
      if (results.some(({ status }) => status === 'rejected')) {
        publish({ ...times, status: times.inventorySyncedAt || times.customersSyncedAt ? 'stale' : 'failed' });
        return;
      }
      lastChecked = Date.now();
      publish({ ...times, status: 'current' });
    } catch {
      if (signal.aborted) return;
      if (!scope) {
        publish({ status: 'unavailable' });
        return;
      }
      try {
        const times = await readTimes(scope);
        publish({ ...times, status: times.inventorySyncedAt || times.customersSyncedAt ? 'stale' : 'failed' });
      } catch {
        publish({ status: 'unavailable' });
      }
    }
  };
  const coordinated = async () => {
    if (navigator.locks) {
      await navigator.locks.request('maruti-medilife-cache-sync', { signal }, run);
    } else {
      await run();
    }
  };
  const request = coordinated().catch(() => {
    publish({ status: 'unavailable' });
  }).finally(() => {
    if (inFlight === request) inFlight = undefined;
  });
  inFlight = request;
  return request;
}

function readTimes(scope: SyncContext) {
  return scoped(scope, 'r', async () => {
    const inventory = await validMetadata('inventory', scope);
    const customers = await validMetadata('customers', scope);
    return { inventorySyncedAt: inventory?.syncedAt, customersSyncedAt: customers?.syncedAt };
  });
}

export async function recoverDataset(dataset: Dataset, scope: SyncContext) {
  const existing = inFlight;
  if (existing) {
    await existing;
    if (scope.signal.aborted) return;
    const stillStale = await scoped(scope, 'r', async () => {
      const row = await validMetadata(dataset, scope);
      return !row || Boolean(row.requiredRevision);
    });
    if (!stillStale) return;
  }
  await refreshCaches();
}

export function startCacheSync(userId: string) {
  stopCacheSync();
  const session = { userId, controller: new AbortController() };
  active = session;
  void refreshCaches();
  const resume = () => {
    if (document.visibilityState === 'visible' && Date.now() - lastChecked >= freshnessMs) void refreshCaches();
  };
  const unsubscribe = useConnectivityStore.subscribe((next, previous) => {
    if ((!next.browserOnline && previous.browserOnline) || (next.apiReachable === false && previous.apiReachable !== false)) {
      const { inventorySyncedAt, customersSyncedAt } = useCacheSync.getState();
      useCacheSync.setState({ status: inventorySyncedAt || customersSyncedAt ? 'stale' : 'failed' });
    }
    if ((next.browserOnline && !previous.browserOnline) || (next.apiReachable && previous.apiReachable === false)) {
      void refreshCaches();
    }
  });
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('focus', resume);
  window.addEventListener('pageshow', resume);
  return () => {
    unsubscribe();
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('focus', resume);
    window.removeEventListener('pageshow', resume);
    if (active === session) stopCacheSync();
  };
}
