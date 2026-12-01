import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { ChevronRight, Plus, RotateCcw, Search, Store } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { StatusBadge } from '@/components/ui/status-badge';
import { useConnectivity } from '@/hooks/use-connectivity';
import { useCacheSync } from '@/lib/sync/service';
import { useAuth } from '@/stores/auth';
import { customerDetail, inactiveCustomers, mutateCustomer, type DuplicateWarning } from './api';
import { CustomerForm } from './customer-form';
import type { CustomerSummary } from './contracts';
import { useCustomers } from './use-customers';
import './customers.css';

type Selection = { mode: 'add' } | { mode: 'detail' | 'edit'; customer: CustomerSummary };
export function CustomersPage() {
  const [search, setSearch] = useState('');
  const [inactive, setInactive] = useState(false);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Selection>();
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const [warnings, setWarnings] = useState<DuplicateWarning[]>([]);
  const [pending, setPending] = useState('');
  usePwaUpdateGuard(Boolean(pending));
  const lifecycleInFlight = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const userId = useAuth((state) => state.user?.id) ?? '';
  const cache = useCustomers(useDeferredValue(search));
  const cacheStatus = useCacheSync((state) => state.status);
  const { browserOnline, onlineOperationsAvailable } = useConnectivity();
  const archived = useQuery({ ...inactiveCustomers(userId, page), enabled: inactive && browserOnline });
  const summary = selected?.mode !== 'add' ? selected?.customer : undefined;
  const detail = useQuery({
    ...customerDetail(userId, summary?.id ?? ''), enabled: Boolean(summary) && browserOnline,
  });
  const active = useCustomers();
  const cached = active?.available ? active.data.find(({ id }) => id === summary?.id) : undefined;
  const address = detail.data ? detail.data.address : cached?.address ?? summary?.address;
  const removed = Boolean(summary?.active && active?.available && !cached);
  const rows = inactive ? archived.data?.data : cache?.available ? cache.data : undefined;
  const syncing = cacheStatus === 'initializing' || cacheStatus === 'syncing';
  const canWrite = onlineOperationsAvailable && !pending;
  const canRestore = canWrite && !archived.isFetching && !archived.isError;
  const emptyInactivePage = inactive && browserOnline && archived.isSuccess && !archived.isFetching && rows?.length === 0;

  useEffect(() => {
    if (emptyInactivePage && page > 1) setPage(page - 1);
  }, [emptyInactivePage, page]);

  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal();
  }, [selected]);

  function announce(message: string, possibleMatches: DuplicateWarning[] = []) {
    setNotice(message);
    setWarnings(possibleMatches);
    setFailure('');
  }

  async function changeStatus(customer: CustomerSummary, kind: 'deactivate' | 'restore') {
    if (!(kind === 'restore' ? canRestore : canWrite) || !navigator.onLine || lifecycleInFlight.current) return;
    lifecycleInFlight.current = true;
    setPending(customer.id);
    if (kind === 'restore') announce('');
    else setFailure('');
    try {
      await mutateCustomer({ kind, id: customer.id });
      announce(kind === 'restore' ? 'Customer restored.' : 'Customer deactivated.');
    } catch {
      setFailure(kind === 'restore' ? 'Could not restore the customer.' : 'Could not deactivate the customer.');
    } finally {
      lifecycleInFlight.current = false;
      setPending('');
    }
  }

  const details = (customer: CustomerSummary) => setSelected({ mode: 'detail', customer });
  const actions = (customer: CustomerSummary) => <div className="customer-actions">
        <Button disabled={!canWrite} onClick={() => setSelected({ mode: 'edit', customer })}>Edit</Button>
        {canWrite && <ConfirmationDialog trigger="Deactivate" title="Deactivate customer"
          message={`Deactivate ${customer.name}? Existing orders will remain available.`}
          confirmLabel="Deactivate customer" onConfirm={() => void changeStatus(customer, 'deactivate')} />}
        {pending === customer.id && <span role="status">Deactivating…</span>}
      </div>;

  return (
    <PageContainer>
      <div className="customers-page">
        <PageHeader title="Customers" />
        <div className="customer-toolbar">
          {!inactive && <label className="customer-search"><Search size={18} aria-hidden="true" />
            <span className="sr-only">Search customers</span>
            <input className="form-input" type="search" placeholder="Search by party name…" value={search}
              onChange={(event) => setSearch(event.target.value)} />
          </label>}
          {!inactive && search && <Button onClick={() => setSearch('')}>Clear search</Button>}
          <Button onClick={() => { setInactive(!inactive); setPage(1); }}>{inactive ? 'Active customers' : 'Inactive customers'}</Button>
          {!inactive && <Button className="customer-add-desktop customer-primary" onClick={() => setSelected({ mode: 'add' })} disabled={!canWrite}>
            <Plus size={18} aria-hidden="true" /> Add customer
          </Button>}
        </div>
        {notice && <p role="status">{notice}</p>}
        {failure && <p role="alert">{failure}</p>}
        {warnings.map((warning) => <aside className="customer-warning" key={warning.code} role="status">
          <strong>Possible duplicate customer</strong>
          <ul>{warning.matches.map((match) => <li key={match.id}>
            <button type="button" onClick={() => details({
              id: match.id, name: 'Matching customer', active: match.active, address: null, updatedAt: '',
            })}>View {match.active ? 'active' : 'inactive'} match ({match.fields.join(', ')})</button>
          </li>)}</ul>
          {warning.truncated && <p>Additional matches exist.</p>}
        </aside>)}
        {!inactive && cache?.available && cache.stale && <p className="customer-warning" role="status">Cached customer information may be outdated. <Link to="/sync">Data synchronization</Link></p>}
        {inactive && !browserOnline && <p role="status">Connect to browse or restore inactive customers.</p>}
        {inactive && archived.isError && browserOnline && <p role="alert">Could not load inactive customers. <Button onClick={() => void archived.refetch()}>Retry</Button></p>}
        {inactive && archived.isLoading && <p role="status">Loading inactive customers…</p>}
        {!inactive && !rows && syncing && <p role="status">Loading customers…</p>}
        {!inactive && !rows && !syncing && <p role="alert">Customer data is unavailable. Open <Link to="/sync">Data synchronization</Link> to retry.</p>}
        {emptyInactivePage && page === 1 && <p role="status">No inactive customers</p>}
        {!inactive && rows?.length === 0 && <p>{search.trim() ? 'No matching customers.' : 'No active customers.'}</p>}
        {inactive && Boolean(rows?.length) && (
          <ul className="inactive-customer-list" aria-label="Inactive customers">
            {rows?.map((customer) => {
              const restoring = pending === customer.id;
              return <li key={customer.id} className="inactive-customer-card">
                <button type="button" className="inactive-customer-details" onClick={() => details(customer)}>
                  <span className="customer-icon"><Store size={20} aria-hidden="true" /></span>
                  <span className="inactive-customer-text">
                    <strong>{customer.name}</strong>
                    {customer.address && <small>{customer.address}</small>}
                    <StatusBadge>Inactive</StatusBadge>
                  </span>
                </button>
                <Button className="customer-restore" disabled={!canRestore} aria-busy={restoring}
                  onClick={() => void changeStatus(customer, 'restore')}>
                  <RotateCcw size={16} aria-hidden="true" />
                  {restoring ? 'Restoring…' : 'Restore'}
                </Button>
              </li>;
            })}
          </ul>
        )}
        {!inactive && rows && rows.length > 0 && <>
          <ul className="customer-list" aria-label="Customers">{rows.map((customer) => <li key={customer.id}>
            <button className="customer-row-title" onClick={() => details(customer)}>
              <span className="customer-icon"><Store size={20} aria-hidden="true" /></span>
              <span><strong>{customer.name}</strong>{customer.address && <small>{customer.address}</small>}</span><ChevronRight size={16} aria-hidden="true" />
            </button>
          </li>)}</ul>
          <table className="customer-table" aria-label="Customers"><thead><tr>
            <th scope="col">Party Name</th><th scope="col">Address</th>
            <th scope="col">Status</th><th scope="col">Actions</th>
          </tr></thead><tbody>{rows.map((customer) => <tr key={customer.id}>
            <th scope="row"><button className="customer-name" onClick={() => details(customer)}>{customer.name}</button></th>
            <td>{customer.address}</td>
            <td><span className={customer.active ? 'customer-active' : ''}>{customer.active ? 'Active' : 'Inactive'}</span></td><td>{actions(customer)}</td>
          </tr>)}</tbody></table>
        </>}
        {!inactive && <Button className="customer-add-mobile customer-primary" onClick={() => setSelected({ mode: 'add' })} disabled={!canWrite}>
          <Plus size={18} aria-hidden="true" /> Add customer
        </Button>}
        {inactive && Boolean(rows?.length) && (page > 1 || archived.data?.pagination.hasMore) && (
          <nav className="customer-actions inactive-customer-pagination" aria-label="Inactive customer pages">
            <Button disabled={page === 1 || archived.isFetching || !browserOnline || Boolean(pending)} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button disabled={!archived.data?.pagination.hasMore || archived.isFetching || !browserOnline || Boolean(pending)} onClick={() => setPage(page + 1)}>Next</Button>
          </nav>
        )}
        <dialog ref={dialog} className="confirmation-dialog customer-dialog" aria-labelledby="customer-dialog-title"
          onClose={(event) => { if (event.target === event.currentTarget) setSelected(undefined); }} onCancel={(event) => {
            if (event.target === event.currentTarget && dialog.current?.querySelector('form[aria-busy="true"]')) event.preventDefault();
          }}>
          {selected && <>
            <h2 id="customer-dialog-title">{selected.mode === 'add' ? 'Add customer' : selected.mode === 'edit' ? 'Edit customer' : detail.data?.name ?? summary?.name}</h2>
            {summary && !detail.data && detail.isFetching && <p role="status">Loading customer details…</p>}
            {summary && detail.isError && <p role="alert">Could not load customer details. {browserOnline && <Button onClick={() => void detail.refetch()}>Retry</Button>}</p>}
            {removed && <p role="status">This customer is no longer in the active list.</p>}
            {selected.mode === 'detail' && address && <dl className="customer-detail">
              <div><dt>Address</dt><dd>{address}</dd></div>
            </dl>}
            {(selected.mode === 'add' || (selected.mode === 'edit' && detail.data?.active && !removed)) ? (
              <CustomerForm key={summary?.id ?? 'new'} customer={selected.mode === 'edit' ? detail.data : undefined}
                disabled={!canWrite} cancel={() => dialog.current?.close()} save={async (input, changes) => {
                  const result = await mutateCustomer(selected.mode === 'add'
                    ? { kind: 'create', input } : { kind: 'edit', id: selected.customer.id, input: changes });
                  announce(selected.mode === 'add' ? 'Customer added.' : result.data.active ? 'Customer updated.' : 'Changes saved. This customer is inactive.', result.warnings);
                  dialog.current?.close();
                }} />
            ) : <div className="dialog-actions">
              <Button onClick={() => dialog.current?.close()}>Close</Button>
              {selected.mode === 'detail' && detail.data?.active && !removed && <Button disabled={!canWrite}
                onClick={() => setSelected({ mode: 'edit', customer: detail.data! })}>Edit customer</Button>}
              {selected.mode === 'detail' && summary?.active && !removed && canWrite && (
                <ConfirmationDialog trigger="Deactivate" title="Deactivate customer"
                  message={`Deactivate ${detail.data?.name ?? summary.name}? Existing orders will remain available.`}
                  confirmLabel="Deactivate customer" onConfirm={() => {
                    dialog.current?.close();
                    void changeStatus(summary, 'deactivate');
                  }} />
              )}
            </div>}
          </>}
        </dialog>
      </div>
    </PageContainer>
  );
}

