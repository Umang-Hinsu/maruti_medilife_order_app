import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { catalogCache } from '@/lib/db/cache';
import { searchCachedCustomers } from '@/lib/sync/repository';
import { useCacheSync } from '@/lib/sync/service';
import { useAuth } from '@/stores/auth';

export function useCustomers(search = '') {
  const user = useAuth((state) => state.user?.id);
  const status = useCacheSync((state) => state.status);
  const [snapshot, setSnapshot] = useState<{ user: string; value: Awaited<ReturnType<typeof searchCachedCustomers>> }>();
  useEffect(() => {
    if (!user) return;
    let sequence = 0;
    const observer = liveQuery(() => catalogCache.sync_metadata.get('customers')).subscribe({
      next: () => {
        const request = ++sequence;
        void searchCachedCustomers(search).then((value) => {
          if (sequence === request) setSnapshot({ user, value });
        });
      },
      error: () => setSnapshot({ user, value: { available: false } }),
    });
    return () => { sequence++; observer.unsubscribe(); };
  }, [user, search, status]);
  return snapshot?.user === user ? snapshot?.value : undefined;
}
