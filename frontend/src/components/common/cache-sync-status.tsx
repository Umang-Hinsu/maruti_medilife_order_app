import { useCacheSync, refreshCaches } from '@/lib/sync/service';
import { useConnectivity } from '@/hooks/use-connectivity';
import { Button } from '@/components/ui/button';

const messages = {
  initializing: 'Preparing inventory and customer cache…',
  syncing: 'Checking for cache updates…',
  current: 'Cached data is up to date.',
  stale: 'Cached stock or customer data may be outdated.',
  failed: 'Could not sync inventory and customers. Retry cache sync.',
  unavailable: 'Browser cache is unavailable. Check browser storage and retry.',
};

export function CacheSyncStatus() {
  const { status, inventorySyncedAt, customersSyncedAt } = useCacheSync();
  const { browserOnline } = useConnectivity();
  const busy = status === 'initializing' || status === 'syncing';
  const stale = status === 'stale' || status === 'failed' || status === 'unavailable';
  return (
    <details className="cache-sync">
      <summary>{stale || busy ? messages[status] : 'Cache status'}</summary>
      <p role="status">{messages[status]}</p>
      {stale && !inventorySyncedAt && <p>Inventory cache is unavailable.</p>}
      {stale && !customersSyncedAt && <p>Customer cache is unavailable.</p>}
      {inventorySyncedAt && <p>Inventory last synced <time dateTime={inventorySyncedAt}>{new Date(inventorySyncedAt).toLocaleString()}</time></p>}
      {customersSyncedAt && <p>Customers last synced <time dateTime={customersSyncedAt}>{new Date(customersSyncedAt).toLocaleString()}</time></p>}
      <Button disabled={busy || !browserOnline} onClick={() => void refreshCaches()}>{stale ? 'Retry cache sync' : 'Refresh cache'}</Button>
    </details>
  );
}
