import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { catalogCache } from '@/lib/db/cache';
import { browseCachedInventory } from '@/lib/sync/repository';
import { useCacheSync } from '@/lib/sync/service';
import { useAuth } from '@/stores/auth';

type InventoryRead = Awaited<ReturnType<typeof browseCachedInventory>>;

export function useInventory(companyId: string, search: string, enabled = true) {
  const [snapshot, setSnapshot] = useState<{ owner?: string; result: InventoryRead }>();
  const owner = useAuth((state) => state.user?.id);
  const status = useCacheSync((state) => state.status);

  useEffect(() => {
    if (!owner || !enabled) return;
    let sequence = 0;
    // Inventory writes always commit metadata with the rows, including across tabs.
    const subscription = liveQuery(() => catalogCache.sync_metadata.get('inventory')).subscribe({
      next: () => {
        const request = ++sequence;
        void browseCachedInventory(companyId, search).then((result) => {
          if (request === sequence) setSnapshot({ owner, result });
        });
      },
      error: () => setSnapshot({ owner, result: { available: false } }),
    });
    return () => {
      sequence++;
      subscription.unsubscribe();
    };
  }, [owner, companyId, search, status, enabled]);

  return enabled && snapshot && snapshot.owner === owner ? snapshot.result : undefined;
}
