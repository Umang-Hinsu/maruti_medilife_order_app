import { useEffect, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { restoreSession, watchSessionLogout } from '@/features/auth/session';
import { useConnectivityEvents } from '@/hooks/use-connectivity';
import { startCacheSync } from '@/lib/sync/service';
import { useAuth } from '@/stores/auth';
import { PwaUpdateNotice } from '@/components/common/pwa-update';
import { usePwaUpdate, usePwaUpdateGuard } from '@/lib/pwa/update';
import { queryClient } from './query-client';

export function AppProviders({ children }: { children: ReactNode }) {
  useConnectivityEvents();
  const userId = useAuth((state) => state.user?.id);
  const verifyingSession = useAuth((state) => state.status === 'loading');
  const applying = usePwaUpdate((state) => state.applying);
  usePwaUpdateGuard(verifyingSession);
  useEffect(() => userId ? startCacheSync(userId) : undefined, [userId]);
  useEffect(() => {
    const stopWatching = watchSessionLogout();
    void restoreSession();
    return stopWatching;
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <PwaUpdateNotice />
      <div inert={applying}>{children}</div>
    </QueryClientProvider>
  );
}
