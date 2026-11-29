import { useState } from 'react';
import { WifiOff } from 'lucide-react';
import { useConnectivity } from '@/hooks/use-connectivity';
import { api } from '@/lib/api/client';

export function OfflineNotice() {
  const { browserOnline, apiReachable, onlineOperationsAvailable } = useConnectivity();
  const [checking, setChecking] = useState(false);
  if (onlineOperationsAvailable) return null;

  async function checkConnection() {
    setChecking(true);
    try {
      await api.get('/health');
    } catch {
      // The API client reports connectivity state.
    } finally {
      setChecking(false);
    }
  }

  return (
    <aside className="offline-notice" aria-label="Connectivity">
      <WifiOff size={18} aria-hidden="true" />
      <span role="status">
        {!browserOnline ? 'Device is offline.' : 'The API could not be reached.'} Order changes need a connection.
      </span>
      {browserOnline && apiReachable === false && (
        <button type="button" className="control" disabled={checking} onClick={() => void checkConnection()}>
          {checking ? 'Checking…' : 'Check connection'}
        </button>
      )}
    </aside>
  );
}
