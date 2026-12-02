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
  refreshing?: boolean;
  versionCheckedAt?: string;
  targets?: Record<Dataset, string>;
  failure?: 'version' | 'snapshot' | 'storage';
  failedDatasets?: Dataset[];
  inventorySyncedAt?: string;
  customersSyncedAt?: string;
}

export const useCacheSync = create<SyncState>(() => ({ status: 'initializing' }));
const freshness = Number(import.meta.env.VITE_CACHE_FRESHNESS_MS ?? 300_000);
export const syncFreshnessMs = Number.isFinite(freshness) && freshness > 0 ? freshness : 300_000;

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
  const publish = (state: Partial<SyncState>) => {
    if (active === session && !signal.aborted) useCacheSync.setState(state);
  };
  publish({ refreshing: true, failure: undefined, failedDatasets: undefined });
  const run = async () => {
    let scope: SyncContext | undefined;
    let step: 'storage' | 'version' = 'storage';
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
      step = 'version';
      const version = await fetchSyncVersions(signal);
      const targets = { inventory: version.inventoryRevision, customers: version.customerRevision };
      publish({ versionCheckedAt: new Date().toISOString(), targets });
      const results = await Promise.allSettled(datasets.map((key) =>
        synchronizeSnapshot(key, targets[key], scope!, key === 'inventory' ? version.resetRevision : undefined)));
      step = 'storage';
      const times = await readTimes(scope);
      const failedDatasets = datasets.filter((_, index) => results[index].status === 'rejected');
      if (failedDatasets.length) {
        publish({ ...times, status: times.inventorySyncedAt || times.customersSyncedAt ? 'stale' : 'failed', failure: 'snapshot', failedDatasets });
        return;
      }
      lastChecked = Date.now();
      publish({ ...times, status: 'current' });
    } catch {
      if (signal.aborted) return;
      if (!scope) {
        publish({ status: 'unavailable', failure: 'storage' });
        return;
      }
      try {
        const times = await readTimes(scope);
        publish({ ...times, status: times.inventorySyncedAt || times.customersSyncedAt ? 'stale' : 'failed', failure: step });
      } catch {
        publish({ status: 'unavailable', failure: 'storage' });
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
    publish({ status: 'unavailable', failure: 'storage' });
  }).finally(() => {
    if (inFlight === request) {
      inFlight = undefined;
      publish({ refreshing: false });
    }
  });
  inFlight = request;
  return request;
}

function readDatasetMetadata(scope: SyncContext) {
  return scoped(scope, 'r', async () => {
    const inventory = await validMetadata('inventory', scope);
    const customers = await validMetadata('customers', scope);
    return { inventory, customers };
  });
}

async function readTimes(scope: SyncContext) {
  const { inventory, customers } = await readDatasetMetadata(scope);
  return { inventorySyncedAt: inventory?.syncedAt, customersSyncedAt: customers?.syncedAt };
}

export function readSyncMetadata() {
  const scope = currentSyncScope();
  if (scope) return readDatasetMetadata(scope);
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
    if (document.visibilityState === 'visible' && Date.now() - lastChecked >= syncFreshnessMs) void refreshCaches();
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
