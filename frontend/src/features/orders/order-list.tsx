import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Search, Store } from 'lucide-react';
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
  function update(fields: Record<string, string>) {
    const next = new URLSearchParams(url);
    for (const [key, value] of Object.entries(fields)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!('page' in fields)) next.delete('page');
    setUrl(next);
  }
  return (
    <PageContainer><div className="order-page order-list-page">
      <PageHeader title={title} />
      {billing ? <div className="order-actions" aria-label="Billing status">
        <Button aria-pressed={status === 'PENDING_BILLING'} onClick={() => update({ status: 'PENDING_BILLING' })}>Pending Billing</Button>
        <Button aria-pressed={status === 'BILLED'} onClick={() => update({ status: 'BILLED' })}>Billed</Button>
      </div> : <Link className="control order-primary order-new" to="/orders/new">New order</Link>}
      <OrderFilters key={[search, customer, url.get('from'), url.get('to'), reconciliation].join('|')}
        search={search ?? ''} customer={customer} from={url.get('from') ?? ''} to={url.get('to') ?? ''}
        reconciliation={reconciliation} apply={update} clear={() => setUrl(billing && status === 'BILLED' ? { status } : {})} />
      {!billing && <label className="order-status-filter">Status<select className="form-input" value={status ?? ''}
        onChange={(event) => update({ status: event.target.value })}>
        <option value="">All orders</option>
        <option value="PENDING_BILLING">Pending Billing</option><option value="BILLED">Billed</option><option value="CANCELLED">Cancelled</option>
      </select></label>}
      {invalidDate && <p role="alert">Start date must be on or before the end date.</p>}
      {(!browserOnline || apiReachable === false) && <p role="status">{rows
        ? 'Showing previously loaded orders. They may be out of date.'
        : 'Connect to load orders.'}</p>}
      {query.isFetching && <p role="status">{rows ? 'Refreshing orders…' : 'Loading orders…'}</p>}
      {query.isError && browserOnline && <p role="alert">Could not refresh orders. <Button onClick={() => void query.refetch()}>Retry</Button></p>}
      {rows?.length === 0 && !query.isError && <p>{page > 1 ? 'No orders on this page.'
        : filtered || (!billing && status) ? 'No matching orders.' : billing
          ? status === 'BILLED' ? 'No billed orders.' : 'No pending billing orders.'
          : 'No orders yet.'}</p>}
      {rows && rows.length > 0 && <OrdersCollection orders={rows} billing={billing} />}
      {(query.data?.pagination.hasMore || page > 1) && <nav className="order-actions" aria-label="Order pages">
        <Button disabled={page === 1 || query.isFetching || !browserOnline} onClick={() => update({ page: String(page - 1) })}>Previous</Button>
        <span>Page {page}</span>
        <Button disabled={!query.data?.pagination.hasMore || query.isFetching || !browserOnline} onClick={() => update({ page: String(page + 1) })}>Next</Button>
      </nav>}
    </div></PageContainer>
  );
}

function OrderFilters({ search, customer, from, to, reconciliation, apply, clear }: {
  search: string; customer: string; from: string; to: string; reconciliation: boolean;
  apply: (fields: Record<string, string>) => void; clear: () => void;
}) {
  const customers = useCustomers();
  const [error, setError] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const rows = customers?.available ? customers.data : [];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const start = String(form.get('from') ?? '');
    const end = String(form.get('to') ?? '');
    if ((start && !dateBoundary(start)) || (end && !dateBoundary(end)) || (start && end && start > end)) {
      setError('Choose a valid date range.'); return;
    }
    setError('');
    apply({ search: String(form.get('search') ?? '').trim(), customerId: String(form.get('customer') ?? ''),
      from: start, to: end, reconcile: form.has('reconcile') ? 'true' : '' });
  }
  return <form className="order-filter-form" onSubmit={submit}>
    <label><Search size={16} aria-hidden="true" /> Search orders<input className="form-input" type="search" name="search"
      defaultValue={search} maxLength={120} placeholder="Order, customer or bill" /></label>
    <Button className="order-filter-toggle" aria-expanded={advanced} aria-controls="order-advanced-filters" onClick={() => setAdvanced(!advanced)}>
      {advanced ? 'Hide filters' : 'More filters'}
    </Button>
    <div id="order-advanced-filters" className="order-advanced-filters" data-expanded={advanced}>
    <label>Customer<select name="customer" className="form-input" defaultValue={customer}>
      <option value="">All customers</option>
      {customer && !rows.some(({ id }) => id === customer) && <option value={customer}>Selected historical customer</option>}
      {rows.map(({ id, name, city, mobile }) => <option key={id} value={id}>{[name, city, mobile].filter(Boolean).join(' · ')}</option>)}
    </select></label>
    <label><CalendarDays size={16} aria-hidden="true" /> From<input name="from" type="date" className="form-input" defaultValue={from} /></label>
    <label>To<input name="to" type="date" className="form-input" defaultValue={to} /></label>
    <label className="order-reconcile-filter"><input type="checkbox" name="reconcile" defaultChecked={reconciliation} /> Reconciliation required</label>
    </div>
    <div className="order-actions"><Button className="order-primary" type="submit">Apply filters</Button><Button
      onClick={(event) => { event.currentTarget.form?.reset(); setError(''); clear(); }}>Clear filters</Button></div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function OrdersCollection({ orders, billing }: { orders: Order[]; billing: boolean }) {
  const actions = (order: Order) => <div className="order-list-actions">
    <Link to={`/orders/${order.id}/invoice`} aria-label={`View order document for ${order.orderNumber}`}>Document</Link>
    {order.status !== 'CANCELLED' && <Link to={`/orders/${order.id}/edit`}>Edit</Link>}
    {billing && order.status === 'PENDING_BILLING' && <Link to={`/orders/${order.id}?billing=mark`}>Mark as billed</Link>}
  </div>;
  const meta = (order: Order) => <>
    <OrderStatusBadge status={order.status} />
    {order.billingReconciliationRequired && <span className="order-reconcile-label">Reconciliation required</span>}
  </>;
  return <>
    <ul className="order-history-mobile" aria-label="Order list">{orders.map((order) => <li key={order.id}>
      <span className="order-store-icon"><Store size={19} aria-hidden="true" /></span>
      <div><strong>{order.customerSnapshot?.name ?? 'Customer unavailable'}</strong>
        <Link to={`/orders/${order.id}`}>{order.orderNumber}</Link>
        <small>{orderDate(order.createdAt)} · {formatMrp(order.totalAmount)}</small>
        {order.externalBillNumber && <small>Bill {order.externalBillNumber}</small>}{actions(order)}</div>
      <div>{meta(order)}</div>
    </li>)}</ul>
    <table className="order-history-desktop" aria-label="Orders"><thead><tr>
      <th scope="col">Order No.</th><th scope="col">Customer</th><th scope="col">Order date</th><th scope="col">Amount</th>
      <th scope="col">Status</th><th scope="col">External bill</th><th scope="col">Actions</th>
    </tr></thead><tbody>{orders.map((order) => <tr key={order.id}>
      <th scope="row"><Link to={`/orders/${order.id}`}>{order.orderNumber}</Link></th>
      <td>{order.customerSnapshot?.name ?? 'Customer unavailable'}</td><td>{orderDate(order.createdAt)}</td>
      <td>{formatMrp(order.totalAmount)}</td><td>{meta(order)}</td><td>{order.externalBillNumber ?? '—'}</td><td>{actions(order)}</td>
    </tr>)}</tbody></table>
  </>;
}
