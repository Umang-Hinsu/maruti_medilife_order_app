import { liveQuery } from 'dexie';
import { useCallback, useEffect, useState } from 'react';
import { catalogCache } from '@/lib/db/cache';
import { browseCachedInventory } from '@/lib/sync/repository';
import { useCacheSync } from '@/lib/sync/service';
import { useAuth } from '@/stores/auth';

export function useInventory(companyId: string, search: string, enabled = true) {
  const read = useCallback(() => browseCachedInventory(companyId, search), [companyId, search]);
  return useInventoryRead(read, enabled);
}

export function useInventoryRead<T>(read: () => Promise<T | { available: false }>, enabled = true, identity?: string) {
  const [snapshot, setSnapshot] = useState<{ owner: string; identity?: string; result: T | { available: false } }>();
  const owner = useAuth((state) => state.user?.id);
  const status = useCacheSync((state) => state.status);

  useEffect(() => {
    if (!owner || !enabled) return;
    let sequence = 0;
    // Inventory writes always commit metadata with the rows, including across tabs.
    const subscription = liveQuery(() => catalogCache.sync_metadata.get('inventory')).subscribe({
      next: () => {
        const request = ++sequence;
        void read().then((result) => {
          if (request === sequence) setSnapshot({ owner, identity, result });
        });
      },
      error: () => setSnapshot({ owner, identity, result: { available: false } }),
    });
    return () => {
      sequence++;
      subscription.unsubscribe();
    };
  }, [owner, read, status, enabled, identity]);

  return enabled && snapshot && snapshot.owner === owner && snapshot.identity === identity ? snapshot.result : undefined;
}
