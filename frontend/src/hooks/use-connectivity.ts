import { useEffect } from 'react';
import { useConnectivityStore } from '@/stores/connectivity';

export function useConnectivity() {
  const browserOnline = useConnectivityStore((state) => state.browserOnline);
  const apiReachable = useConnectivityStore((state) => state.apiReachable);
  return { browserOnline, apiReachable, onlineOperationsAvailable: browserOnline && apiReachable !== false };
}

export function useConnectivityEvents() {
  useEffect(() => {
    const update = () => useConnectivityStore.setState({ browserOnline: navigator.onLine });
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
}
