import { useDeferredValue, useEffect, useState } from 'react';
import { getCachedCustomer } from '@/lib/sync/repository';
import { Button } from '@/components/ui/button';
import { useCustomers } from './use-customers';

export function CustomerSelector({ value, onChange, onAdd }: {
  value: string;
  onChange: (id: string) => void;
  onAdd?: () => void;
}) {
  const [search, setSearch] = useState('');
  const cache = useCustomers(useDeferredValue(search));
  const all = useCustomers();
  const selected = all?.available ? all.data.find((customer) => customer.id === value) : undefined;
  useEffect(() => {
    if (!value || !all?.available || selected) return;
    let current = true;
    void getCachedCustomer(value).then((result) => {
      if (current && result.available && !result.data) onChange('');
    });
    return () => { current = false; };
  }, [all, onChange, selected, value]);
  return (
    <fieldset className="customer-selector">
      <legend>Customer</legend>
      <label>Search customers<input className="form-input" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <label>Select customer<select className="form-input" value={selected?.id ?? ''} onChange={(event) => onChange(event.target.value)} disabled={!cache?.available}>
        <option value="">Select a customer</option>
        {selected && cache?.available && !cache.data.some(({ id }) => id === selected.id) && <option value={selected.id}>{[selected.name, selected.address].filter(Boolean).join(' \u00b7 ')}</option>}
        {cache?.available && cache.data.map(({ id, name, address }) =>
          <option key={id} value={id}>{[name, address].filter(Boolean).join(' · ')}</option>)}
      </select></label>
      {!cache?.available && <p role="status">Customer cache unavailable.</p>}
      {cache?.available && !cache.data.length && <p>No matching customers.</p>}
      {value && <Button onClick={() => onChange('')}>Clear customer</Button>}
      {onAdd && <Button onClick={onAdd}>Add customer</Button>}
    </fieldset>
  );
}
