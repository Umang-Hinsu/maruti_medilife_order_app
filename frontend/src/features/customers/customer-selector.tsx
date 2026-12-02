import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { normalizedName } from '@/lib/db/cache';
import { useCacheSync } from '@/lib/sync/service';
import { useCustomers } from './use-customers';

export function CustomerSelector({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const picker = useRef<HTMLDivElement>(null);
  const activeOption = useRef<HTMLLIElement>(null);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const focusNext = useRef(false);
  const cache = useCustomers();
  const status = useCacheSync((state) => state.status);
  const customers = cache?.available ? cache.data : undefined;
  const selected = customers?.find((customer) => customer.active && customer.id === value);
  const term = normalizedName(search);
  const matches = term ? customers?.filter((customer) => customer.active && customer.normalizedName.includes(term)) : undefined;
  const showDropdown = !selected && open && Boolean(matches);
  const activeMatch = showDropdown ? matches?.[activeIndex] : undefined;
  const loading = !cache || (!customers && (status === 'initializing' || status === 'syncing'));

  useEffect(() => {
    if (value && customers && !selected) onChange('');
  }, [value, customers, selected, onChange]);

  useEffect(() => {
    if (!focusNext.current) return;
    focusNext.current = false;
    (selected ? change.current : input.current)?.focus();
  }, [selected]);

  useEffect(() => {
    if (!showDropdown) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => document.removeEventListener('pointerdown', dismissOutside, true);
  }, [showDropdown]);

  useEffect(() => {
    if (activeMatch) activeOption.current?.scrollIntoView({ block: 'nearest' });
  }, [activeMatch]);

  function select(id: string) {
    focusNext.current = true;
    setOpen(false);
    setActiveIndex(-1);
    setSearch('');
    onChange(id);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && showDropdown) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActiveIndex(-1);
    }
    if (event.key === 'Enter' && showDropdown) {
      event.preventDefault();
      if (activeMatch) select(activeMatch.id);
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && matches?.length) {
      event.preventDefault();
      setOpen(true);
      if (!activeMatch) {
        setActiveIndex(event.key === 'ArrowDown' ? 0 : matches.length - 1);
      } else {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActiveIndex(Math.max(0, Math.min(activeIndex + step, matches.length - 1)));
      }
    }
  }

  return <fieldset className="customer-selector">
    <legend>Customer</legend>
    {selected ? <div className="customer-picker-selected">
      <div><strong>{selected.name}</strong>{selected.address && <small>{selected.address}</small>}</div>
      <Button ref={change} onClick={() => { focusNext.current = true; onChange(''); }}>Change customer</Button>
    </div> : <div className="customer-picker" ref={picker} onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    }}>
      <label>Search customers
        <input ref={input} type="search" role="combobox" className="form-input" value={search}
          aria-autocomplete="list" aria-expanded={showDropdown}
          aria-controls={showDropdown ? listId : undefined}
          aria-activedescendant={activeMatch ? `${listId}-${activeMatch.id}` : undefined}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          onChange={(event) => {
            setSearch(event.target.value);
            setOpen(true);
            setActiveIndex(-1);
          }}
          onKeyDown={handleKeyDown} autoComplete="off" />
      </label>
      {showDropdown && <div className="customer-picker-popup">
        <ul id={listId} className="customer-picker-results" role="listbox" aria-label="Matching customers">
          {matches?.map(({ id, name, address }, index) => <li key={id} id={`${listId}-${id}`}
            ref={index === activeIndex ? activeOption : undefined}
            role="option" aria-selected={index === activeIndex}
            onMouseDown={(event) => event.preventDefault()} onClick={() => select(id)}>
            <strong>{name}</strong>{address && <small>{address}</small>}
          </li>)}
        </ul>
        {!matches?.length && <p role="status">No customers found</p>}
      </div>}
    </div>}
    {loading && <p role="status">Loading customers…</p>}
    {!loading && !customers && <p role="status">Customer data is unavailable. Open <Link to="/sync">Data synchronization</Link> to retry.</p>}
    {cache?.available && cache.stale && <p role="status">Cached customer information may be outdated. <Link to="/sync">Data synchronization</Link></p>}
  </fieldset>;
}
