import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { normalizedName } from '@/lib/db/cache';
import { useCacheSync } from '@/lib/sync/service';
import { useCustomers } from './use-customers';

export function CustomerSelector({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [search, setSearch] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const focusNext = useRef(false);
  const cache = useCustomers();
  const status = useCacheSync((state) => state.status);
  const customers = cache?.available ? cache.data : undefined;
  const selected = customers?.find((customer) => customer.active && customer.id === value);
  const term = normalizedName(search);
  const matches = customers?.filter((customer) => customer.active && customer.normalizedName.includes(term));
  const loading = !cache || (!customers && (status === 'initializing' || status === 'syncing'));

  useEffect(() => {
    if (value && customers && !selected) onChange('');
  }, [value, customers, selected, onChange]);

  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    (selected ? change.current : input.current)?.focus();
  }, [selected]);

  return <fieldset className="customer-selector">
    <legend>Customer</legend>
    {selected ? <div className="customer-picker-selected">
      <div><strong>{selected.name}</strong>{selected.address && <small>{selected.address}</small>}</div>
      <Button ref={change} onClick={() => { focusNext.current = true; onChange(''); }}>Change customer</Button>
    </div> : <label>Search customers
      <input ref={input} type="search" className="form-input" value={search}
        onChange={(event) => setSearch(event.target.value)} autoComplete="off" />
    </label>}
    {loading && <p role="status">Loading customers…</p>}
    {!loading && !customers && <p role="status">Customer data is unavailable. Open <Link to="/sync">Data synchronization</Link> to retry.</p>}
    {cache?.available && cache.stale && <p role="status">Cached customer information may be outdated. <Link to="/sync">Data synchronization</Link></p>}
    {!selected && matches && (matches.length ? <ul className="customer-picker-results" aria-label="Matching customers">
      {matches.map(({ id, name, address }) => <li key={id}>
        <button type="button" onClick={() => { focusNext.current = true; setSearch(''); onChange(id); }}>
          <strong>{name}</strong>{address && <small>{address}</small>}
        </button>
      </li>)}
    </ul> : <p role="status">{term ? 'No matching customers.' : 'No active customers.'}</p>)}
  </fieldset>;
}
