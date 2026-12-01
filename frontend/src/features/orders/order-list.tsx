import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Search, SlidersHorizontal, Store } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { useAuth } from '@/stores/auth';
import { useConnectivity } from '@/hooks/use-connectivity';
import { api } from '@/lib/api/client';
import type { Paginated } from '@/types/api';
import { formatMrp } from '@/features/inventory/presentation';
import { useCustomers } from '@/features/customers/use-customers';
import { OrderStatusBadge, orderDate } from '@/features/billing/status';
import type { Order, OrderStatus } from './contracts';
import { ordersKey } from './mutations';
import './orders.css';
import './order-list.css';

const statuses = ['PENDING_BILLING', 'BILLED', 'CANCELLED'] as const;
const dateBoundary = (date: string | null, end = false) =>
  date && !date.startsWith('0000-') && z.iso.date().safeParse(date).success
    ? `${date}T${end ? '23:59:59.999' : '00:00:00.000'}+05:30`
    : undefined;

export function OrderHistoryPage() { return <OrderList />; }
export function BillingPage() { return <OrderList billing />; }

function OrderList({ billing = false }: { billing?: boolean }) {
  const [url, setUrl] = useSearchParams();
  const [searchReset, setSearchReset] = useState(0);
  const user = useAuth((state) => state.user?.id);
  const { browserOnline, apiReachable } = useConnectivity();
  const selected = url.get('status') as OrderStatus | null;
  const status = billing ? (selected === 'BILLED' ? 'BILLED' : 'PENDING_BILLING')
    : selected && statuses.includes(selected) ? selected : undefined;
  const pageText = url.get('page') ?? '';
  const page = /^[1-9]\d{0,5}$/.test(pageText) ? Number(pageText) : 1;
  const customer = url.get('customerId') ?? '';
  const search = url.get('search')?.trim().slice(0, 120);
  const from = dateBoundary(url.get('from'));
  const to = dateBoundary(url.get('to'), true);
  const reconciliation = url.get('reconcile') === 'true';
  const invalidDate = Boolean(from && to && from > to);
  const filters = {
    status, search: search || undefined, customerId: z.uuid().safeParse(customer).success ? customer : undefined,
    from, to, billingReconciliationRequired: reconciliation ? 'true' : undefined, page, limit: 25,
  };
  const query = useQuery({
    queryKey: [...ordersKey, user, 'list', filters],
    enabled: Boolean(user && browserOnline && !invalidDate),
    queryFn: async ({ signal }) => (await api.get<Paginated<Order>>('/orders', { signal, params: filters })).data,
  });
  const title = billing ? 'Billing' : 'Orders';
  const rows = query.data?.data;
  const filtered = Boolean(search || customer || from || to || reconciliation);
  const update = useCallback((fields: Record<string, string>, replace = false) => {
    const next = new URLSearchParams(url);
    for (const [key, value] of Object.entries(fields)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('page' in fields)) next.delete('page');
    setUrl(next, { replace });
  }, [url, setUrl]);
  return (
    <PageContainer><div className="order-page order-list-page">
      <PageHeader title={title} />
      {billing ? <div className="order-tabs" role="group" aria-label="Billing status">
        <Button aria-pressed={status === 'PENDING_BILLING'} onClick={() => update({ status: 'PENDING_BILLING' })}>Pending</Button>
        <Button aria-pressed={status === 'BILLED'} onClick={() => update({ status: 'BILLED' })}>Billed</Button>
      </div> : <Link className="control order-primary order-new" to="/orders/new">New order</Link>}
      <div className="order-list-toolbar">
        <OrderSearch key={searchReset} search={search ?? ''} apply={update} />
        {!billing && <label className="order-status-filter">Status<select className="form-input" value={status ?? ''}
          onChange={(event) => update({ status: event.target.value })}>
          <option value="">All</option>
          <option value="PENDING_BILLING">Pending</option><option value="BILLED">Billed</option><option value="CANCELLED">Cancelled</option>
        </select></label>}
        <OrderFilters customer={customer} from={url.get('from') ?? ''} to={url.get('to') ?? ''}
          reconciliation={reconciliation} apply={update} clear={() => {
            setSearchReset((value) => value + 1);
            setUrl(billing && status === 'BILLED' ? { status } : {});
          }} />
      </div>
      {billing && <Link className="order-reconciliation-link" to="/orders?status=CANCELLED&reconcile=true">Cancelled orders requiring reconciliation</Link>}
      {invalidDate && <p role="alert">Start date must be on or before the end date.</p>}
      {(!browserOnline || apiReachable === false) && <p role="status">{rows
        ? 'Showing previously loaded orders. They may be out of date.'
        : 'Connect to load orders.'}</p>}
      {query.isFetching && <p role="status">{rows ? 'Refreshing orders…' : 'Loading orders…'}</p>}
      {query.isError && browserOnline && <p role="alert">Could not refresh orders. <Button onClick={() => void query.refetch()}>Retry</Button></p>}
      {rows?.length === 0 && !query.isFetching && !query.isError && <p>{page > 1 ? 'No orders on this page.'
        : filtered || (!billing && status) ? 'No matching orders.' : billing
          ? status === 'BILLED' ? 'No billed orders.' : 'No pending billing orders.'
          : 'No orders found.'}</p>}
      {rows && rows.length > 0 && <OrdersCollection orders={rows} />}
      {(query.data?.pagination.hasMore || page > 1) && <nav className="order-actions" aria-label="Order pages">
        <Button disabled={page === 1 || query.isFetching || !browserOnline} onClick={() => update({ page: String(page - 1) })}>Previous</Button>
        <span>Page {page}</span>
        <Button disabled={!query.data?.pagination.hasMore || query.isFetching || !browserOnline} onClick={() => update({ page: String(page + 1) })}>Next</Button>
      </nav>}
    </div></PageContainer>
  );
}

function OrderSearch({ search, apply }: {
  search: string; apply: (fields: Record<string, string>, replace?: boolean) => void;
}) {
  const [draft, setDraft] = useState({ applied: search, value: search });
  if (draft.applied !== search) setDraft({ applied: search, value: search });
  const term = draft.value.trim();
  useEffect(() => {
    if (term === search) return;
    const timeout = window.setTimeout(() => apply({ search: term }, true), 300);
    return () => window.clearTimeout(timeout);
  }, [term, search, apply]);

  return <form className="order-search-form" role="search" onSubmit={(event) => {
    event.preventDefault();
    if (term !== search) apply({ search: term }, true);
  }}>
    <label><Search size={16} aria-hidden="true" /><span className="sr-only">Search orders</span>
      <input className="form-input" type="search" value={draft.value} onChange={(event) => setDraft({ applied: search, value: event.target.value })}
        maxLength={120} placeholder="Order, customer or bill" /></label>
  </form>;
}

function OrderFilters({ customer, from, to, reconciliation, apply, clear }: {
  customer: string; from: string; to: string; reconciliation: boolean;
  apply: (fields: Record<string, string>) => void; clear: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const cached = useCustomers();
  const rows = cached?.available ? cached.data : [];
  const customerName = rows.find(({ id }) => id === customer)?.name;
  const active = Boolean(customer || from || to || reconciliation);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const start = String(form.get('from') ?? '');
    const end = String(form.get('to') ?? '');
    if ((start && !dateBoundary(start)) || (end && !dateBoundary(end)) || (start && end && start > end)) {
      setError('Choose a valid date range.');
      return;
    }
    dialog.current?.close();
    apply({ customerId: String(form.get('customer') ?? ''), from: start, to: end, reconcile: form.has('reconcile') ? 'true' : '' });
  }
  return <>
    <Button className="order-filter-trigger" aria-haspopup="dialog" onClick={() => {
      dialog.current?.querySelector('form')?.reset();
      setError('');
      dialog.current?.showModal();
    }}><SlidersHorizontal size={18} aria-hidden="true" /> Filters</Button>
    {active && <p className="order-active-filters" role="status">
      {[customer ? customerName || 'Historical customer' : '', from ? `From ${from}` : '',
        to ? `Through ${to}` : '', reconciliation ? 'Reconciliation required' : ''].filter(Boolean).join(' · ')}
    </p>}
    <dialog ref={dialog} className="confirmation-dialog order-filter-dialog" aria-labelledby="order-filter-title">
      <h2 id="order-filter-title">Filter orders</h2>
      <form key={JSON.stringify([customer, from, to, reconciliation])} onSubmit={submit}>
        <label>Customer<select name="customer" className="form-input" defaultValue={customer}>
          <option value="">All customers</option>
          {customer && !customerName && <option value={customer}>Selected historical customer</option>}
          {rows.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>From<input name="from" type="date" className="form-input" defaultValue={from} /></label>
        <label>To<input name="to" type="date" className="form-input" defaultValue={to} /></label>
        <label className="order-reconcile-filter"><input type="checkbox" name="reconcile" defaultChecked={reconciliation} /> Reconciliation required</label>
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <Button onClick={() => dialog.current?.close()}>Close</Button>
          <Button onClick={() => { dialog.current?.close(); clear(); }}>Clear filters</Button>
          <Button className="order-primary" type="submit">Apply filters</Button>
        </div>
      </form>
    </dialog>
  </>;
}

function OrdersCollection({ orders }: { orders: Order[] }) {
  const location = useLocation();
  const state = { orderList: location.pathname + location.search };
  const party = (order: Order) => order.customerSnapshot?.name ?? 'Customer unavailable';
  const meta = (order: Order) => <>
    <OrderStatusBadge status={order.status} />
    {order.billingReconciliationRequired && <span className="order-reconcile-label">Reconciliation required</span>}
  </>;
  return <>
    <ul className="order-history-mobile" aria-label="Order list">{orders.map((order) => <li key={order.id}>
      <Link className="order-card" to={`/orders/${order.id}`} state={state} aria-label={order.orderNumber}
        aria-describedby={`order-card-${order.id} order-amount-${order.id}`}>
        <span className="order-store-icon"><Store size={19} aria-hidden="true" /></span>
        <div id={`order-card-${order.id}`}>
          <strong>{order.orderNumber}</strong>
          <span>{party(order)}</span>
          <small><time dateTime={order.createdAt}>{orderDate(order.createdAt)}</time></small>
          <small>{meta(order)}</small>
        </div>
        <span className="order-card-amount" id={`order-amount-${order.id}`}><strong>{formatMrp(order.totalAmount)}</strong><ChevronRight size={17} aria-hidden="true" /></span>
      </Link>
    </li>)}</ul>
    <table className="order-history-desktop" aria-label="Orders"><thead><tr>
      <th scope="col">Order No.</th><th scope="col">Customer</th><th scope="col">Order date</th>
      <th scope="col">Status</th><th scope="col">Total amount</th><th scope="col">Details</th>
    </tr></thead><tbody>{orders.map((order) => <tr key={order.id}>
      <th scope="row"><Link to={`/orders/${order.id}`} state={state}>{order.orderNumber}</Link></th>
      <td>{party(order)}</td><td><time dateTime={order.createdAt}>{orderDate(order.createdAt)}</time></td>
      <td>{meta(order)}</td><td>{formatMrp(order.totalAmount)}</td>
      <td><Link className="order-table-link" to={`/orders/${order.id}`} state={state} aria-label={`View details for ${order.orderNumber}`}>
        <ChevronRight size={18} aria-hidden="true" /></Link></td>
    </tr>)}</tbody></table>
  </>;
}
