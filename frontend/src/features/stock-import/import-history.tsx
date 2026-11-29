import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/stores/auth';
import { useConnectivity } from '@/hooks/use-connectivity';
import { getImport, listImports, stockImportsKey } from './api';
import { ImportResultCounts } from './import-summary';

export const importDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});

export function ImportHistory() {
  const user = useAuth((state) => state.user?.id);
  const { browserOnline } = useConnectivity();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string>();
  const history = useQuery({
    queryKey: [...stockImportsKey, user, 'list', page],
    enabled: Boolean(user && browserOnline),
    queryFn: ({ signal }) => listImports(page, signal),
  });
  return <section className="import-panel" aria-labelledby="import-history-title">
    <h2 id="import-history-title">Import history</h2>
    {!browserOnline && <p role="status">Connect to load current import history.</p>}
    {history.isFetching && <p role="status">Loading import history…</p>}
    {history.isError && <p role="alert">Could not load import history. <Button onClick={() => void history.refetch()} disabled={!browserOnline}>Retry history</Button></p>}
    {history.data?.data.length === 0 && !history.isError && <p>{page > 1 ? 'No imports on this page.' : 'No successful imports yet.'}</p>}
    <ul className="import-history">{history.data?.data.map((row) => (
      <li key={row.id}>
        <div><strong>{row.fileName}</strong><p>{importDate.format(new Date(row.importedAt))} · {row.username} · Applied</p>
          <p>{row.counts.totalCompanies} companies · {row.counts.totalProducts} products · Revision {row.inventoryRevision}</p>
          <small>Import ID {row.id}</small></div>
        <Button aria-expanded={selected === row.id} onClick={() => setSelected(selected === row.id ? undefined : row.id)}>
          {selected === row.id ? 'Hide import details' : 'View import details'}
        </Button>
        {selected === row.id && <ImportDetails key={row.id} id={row.id} />}
      </li>
    ))}</ul>
    {(page > 1 || history.data?.pagination.hasMore) && <nav aria-label="Import history pages" className="import-actions">
      <Button disabled={page === 1 || history.isFetching || !browserOnline} onClick={() => { setSelected(undefined); setPage(page - 1); }}>Previous imports</Button>
      <span>Page {page}</span>
      <Button disabled={!history.data?.pagination.hasMore || history.isFetching || !browserOnline}
        onClick={() => { setSelected(undefined); setPage(page + 1); }}>Next imports</Button>
    </nav>}
  </section>;
}

function ImportDetails({ id }: { id: string }) {
  const user = useAuth((state) => state.user?.id);
  const { browserOnline } = useConnectivity();
  const details = useQuery({
    queryKey: [...stockImportsKey, user, 'detail', id],
    enabled: Boolean(user && browserOnline),
    queryFn: ({ signal }) => getImport(id, signal),
  });
  if (details.isError) return <p role="alert">Could not load import details. <Button disabled={!browserOnline} onClick={() => void details.refetch()}>Retry details</Button></p>;
  if (!details.data) return <p role="status">{browserOnline ? 'Loading import details…' : 'Connect to load import details.'}</p>;
  return <div className="import-detail">
    <p>Inventory revision {details.data.baseRevision} → {details.data.inventoryRevision}</p>
    <p>SHA-256 <code>{details.data.fileChecksum}</code></p>
    <ImportResultCounts result={details.data} />
  </div>;
}
