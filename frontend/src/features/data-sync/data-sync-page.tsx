import { liveQuery } from 'dexie';
import { RefreshCw } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { useConnectivity } from '@/hooks/use-connectivity';
import { catalogCache, type Dataset, type DatasetMetadata } from '@/lib/db/cache';
import { older } from '@/lib/sync/contracts';
import { readSyncMetadata, refreshCaches, syncFreshnessMs, useCacheSync } from '@/lib/sync/service';
import { useAuth } from '@/stores/auth';
import { ProductImageCachePanel } from './product-image-cache-panel';
import './data-sync.css';

const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata' });
const countFormat = new Intl.NumberFormat('en-IN');

function useExpiredVersionCheck(checkedAt?: string) {
  const deadline = checkedAt ? Date.parse(checkedAt) + syncFreshnessMs : 0;
  return useSyncExternalStore((notify) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return () => {};
    const timer = window.setTimeout(notify, remaining);
    return () => window.clearTimeout(timer);
  }, () => Date.now() >= deadline);
}

function Timestamp({ date }: { date?: string }) {
  if (!date || !Number.isFinite(Date.parse(date))) return <>Unavailable</>;
  return <time dateTime={date}>{dateFormat.format(new Date(date))} IST</time>;
}

function DatasetPanel({ title, dataset, metadata, status }: {
  title: string; dataset: Dataset; metadata?: DatasetMetadata; status: string;
}) {
  return <section className="sync-panel" aria-labelledby={`sync-${dataset}-title`}>
    <h2 id={`sync-${dataset}-title`}>{title}</h2>
    <p className="sync-dataset-status">{status}</p>
    {metadata && <dl>
      <div><dt>{dataset === 'inventory' ? 'Active products' : 'Active customers'}</dt><dd>{countFormat.format(metadata.rowCount)}</dd></div>
      {dataset === 'inventory' && metadata.companyCount !== undefined && <div><dt>Active companies</dt><dd>{countFormat.format(metadata.companyCount)}</dd></div>}
      <div><dt>Last synchronized</dt><dd><Timestamp date={metadata.syncedAt} /></dd></div>
      {metadata.downloadedAt && <div><dt>Last snapshot download</dt><dd><Timestamp date={metadata.downloadedAt} /></dd></div>}
    </dl>}
  </section>;
}

type Metadata = Awaited<ReturnType<typeof readSyncMetadata>>;
type Overview = { owner?: string; data?: Metadata; failed?: boolean };

export function DataSyncPage() {
  const state = useCacheSync();
  const owner = useAuth((state) => state.user?.id);
  const { browserOnline, apiReachable } = useConnectivity();
  const [overview, setOverview] = useState<Overview>();
  const { status, refreshing, versionCheckedAt } = state;
  const expired = useExpiredVersionCheck(versionCheckedAt);

  useEffect(() => {
    let sequence = 0;
    const subscription = liveQuery(() => catalogCache.sync_metadata.toArray()).subscribe({
      next: () => {
        const request = ++sequence;
        void Promise.resolve(readSyncMetadata()).then(
          (data) => { if (request === sequence) setOverview({ owner, data }); },
          () => { if (request === sequence) setOverview({ owner, failed: true }); },
        );
      },
      error: () => setOverview({ owner, failed: true }),
    });
    return () => {
      sequence++;
      subscription.unsubscribe();
    };
  }, [owner, status, refreshing, versionCheckedAt]);

  const local = overview?.owner === owner ? overview : undefined;
  const inventory = local?.data?.inventory;
  const customers = local?.data?.customers;
  const storageFailed = status === 'unavailable' || state.failure === 'storage' || local?.failed;
  const failure = state.failure || storageFailed || apiReachable === false;
  const initial = !inventory && !customers;
  function datasetStatus(dataset: Dataset, metadata?: DatasetMetadata) {
    if (refreshing && browserOnline) return 'Synchronizing data';
    if (storageFailed) return 'Local data unavailable';
    if (state.failedDatasets?.includes(dataset)) return 'Synchronization failed';
    if (!metadata) return 'Initial data download required';
    if (!browserOnline || apiReachable === false || expired || state.failure === 'version') return 'Data needs refreshing';
    const target = state.targets?.[dataset];
    return target && !metadata.requiredRevision && !older(metadata.revision, target) ? 'Up to date' : 'Data needs refreshing';
  }
  const inventoryStatus = datasetStatus('inventory', inventory);
  const customerStatus = datasetStatus('customers', customers);
  const current = !failure && status === 'current' && inventoryStatus === 'Up to date' && customerStatus === 'Up to date';
  const overall = !browserOnline ? 'You are offline' : refreshing ? 'Synchronizing data'
    : failure ? 'Synchronization failed' : current ? 'All data up to date'
      : initial ? 'Initial data download required' : 'Data needs refreshing';
  const explanation = storageFailed ? 'Local storage is unavailable. Check browser storage and retry.'
    : apiReachable === false ? 'The server could not be reached. Try again when the connection returns.'
      : state.failure === 'version' ? 'Could not check for updated inventory and customers. Try refreshing again.'
        : state.failure === 'snapshot' ? 'One or more downloads failed. Previously available data is preserved.'
          : !browserOnline ? 'Previously synchronized inventory and customers remain available.'
            : !refreshing && !initial && !current ? 'Refresh to check for inventory and customer updates.' : undefined;

  return <PageContainer><div className="data-sync-page">
    <PageHeader title="Data synchronization" />
    <section className="sync-panel sync-overall" aria-labelledby="sync-overall-title" aria-busy={refreshing}>
      <div aria-live="polite">
        <h2 id="sync-overall-title">{overall}</h2>
        {explanation && !refreshing && <p>{explanation}</p>}
        {versionCheckedAt && <p>Last successful version check <Timestamp date={versionCheckedAt} /></p>}
      </div>
      <Button className="sync-refresh" aria-busy={refreshing} disabled={refreshing || !browserOnline} onClick={() => void refreshCaches()}>
        <RefreshCw size={18} aria-hidden="true" /> {refreshing ? 'Synchronizing data' : 'Refresh data'}
      </Button>
    </section>
    <div className="sync-datasets">
      <DatasetPanel title="Inventory" dataset="inventory" metadata={inventory} status={inventoryStatus} />
      <DatasetPanel title="Customers" dataset="customers" metadata={customers} status={customerStatus} />
    </div>
    <ProductImageCachePanel revision={inventory?.revision} />
  </div></PageContainer>;
}
