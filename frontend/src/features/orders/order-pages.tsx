import { OrderStatusBadge, orderDate } from '@/features/billing/status';
import { OrderBilling } from '@/features/billing/order-billing';
import { useEffect, useState } from 'react';
import { Link, useBeforeUnload, useBlocker } from 'react-router';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import { Button } from '@/components/ui/button';
import { useConnectivity } from '@/hooks/use-connectivity';
import { useAuth } from '@/stores/auth';
import { formatMrp } from '@/features/inventory/presentation';
import { queryClient } from '@/app/providers/query-client';
import { useOrderDetail } from './api';
import { OrderForm } from './order-form';
import type { OrderDetail } from './contracts';
import { ordersKey } from './mutations';
import { useOrderSubmission } from './use-order-submission';
import { SubmissionFeedback } from './submission-feedback';
import './orders.css';

export function NewOrderPage() { return <OrderForm />; }


export function OrderEditPage() {
  const query = useOrderDetail();
  if (!query.data) return <OrderQueryState query={query} title="Edit order" />;
  if (query.data.status === 'CANCELLED') return <PageContainer><PageHeader title="Edit order" />
    <p>Cancelled orders cannot be edited.</p><Link to={`/orders/${query.data.id}`}>Back to order details</Link></PageContainer>;
  return <OrderForm key={query.data.id} order={query.data} />;
}

export function OrderDetailsPage() {
  const query = useOrderDetail();
  if (!query.data) return <OrderQueryState query={query} title="Order details" />;
  return <OrderRecord key={query.data.id} order={query.data} />;
}

function OrderQueryState({ query, title }: { query: ReturnType<typeof useOrderDetail>; title: string }) {
  const { browserOnline } = useConnectivity();
  return <PageContainer><PageHeader title={title} />
    {!browserOnline ? <p role="status">Connect to load this order.</p>
      : query.isFetching ? <p role="status">Loading order…</p>
      : <><p role="alert">Could not load this order.</p><Button onClick={() => void query.refetch()}>Retry order</Button></>}
  </PageContainer>;
}

function OrderRecord({ order }: { order: OrderDetail }) {
  const userId = useAuth((state) => state.user?.id);
  const { onlineOperationsAvailable: online } = useConnectivity();
  const [notice, setNotice] = useState('');
  const submission = useOrderSubmission((saved, request) => {
    queryClient.setQueryData<OrderDetail>([...ordersKey, userId, 'detail', saved.id], (current) =>
      current && current.revision > saved.revision ? current : saved);
    setNotice(request.path.endsWith('/status')
      ? saved.status === 'BILLED' ? 'Order marked as billed.' : 'Order reopened for billing.'
      : request.path.endsWith('/acknowledge') ? 'External reconciliation acknowledged.' : 'Order cancelled.');
  });
  const unresolved = Boolean(submission.uncertain || submission.busy);
  const blocker = useBlocker(({ nextLocation }) => unresolved && Boolean(useAuth.getState().user) && nextLocation.pathname !== '/login');
  useBeforeUnload((event) => { if (unresolved) { event.preventDefault(); event.returnValue = ''; } });
  useEffect(() => { if (blocker.state === 'blocked') blocker.reset(); }, [blocker]);


  function cancel() {
    if (!online || submission.busy || submission.uncertain) return;
    void submission.send({
      method: 'post', path: `/orders/${order.id}/cancel`,
      body: { mutationRequestId: crypto.randomUUID(), expectedOrderRevision: order.revision },
    });
  }
  return (
    <PageContainer><div className="order-page">
      <PageHeader title={`Order ${order.orderNumber}`} />
      <div className="order-panel order-record">
        <p><OrderStatusBadge status={order.status} /> <time dateTime={order.createdAt}>{orderDate(order.createdAt)}</time></p>
        <h2>{order.customerSnapshot?.name ?? 'Customer snapshot unavailable'}</h2>
        {order.customerSnapshot && <p>{[order.customerSnapshot.contactPerson, order.customerSnapshot.mobile, order.customerSnapshot.address,
          order.customerSnapshot.city, order.customerSnapshot.gstin].filter(Boolean).join(' · ')}</p>}
        {order.externalBillNumber && <p>External bill {order.externalBillNumber}</p>}
        {order.billingReconciliationRequired && <p className="order-warning" role="status">External billing reconciliation required in PharmaCare.</p>}
        {order.notes && <p>Order notes: {order.notes}</p>}
        {!online && <p role="status">Order actions require a live API connection. Displayed details may be outdated.</p>}
        <ul className="order-lines" aria-label="Order items">{order.items.map((item) => (
          <li key={item.id}><strong>{item.productNameSnapshot}</strong>
            <p>{item.companyNameSnapshot} · {item.packingSnapshot}</p>
            <p>{formatMrp(item.mrpSnapshot)} × {item.quantity} <strong className="order-line-amount">{formatMrp(item.lineTotal)}</strong></p>
          </li>
        ))}</ul>
        <p>Total quantity <strong>{order.totalQuantity}</strong></p>
        <p className="order-total">Confirmed total <strong>{formatMrp(order.totalAmount)}</strong></p>
        {order.status !== 'CANCELLED' && !submission.uncertain && !submission.reconciliation && (
          <div className="order-actions">
            {online && !submission.busy && <>
              <Link className="control order-primary" to={`/orders/${order.id}/edit`}>Edit order</Link>
              <ConfirmationDialog trigger="Cancel order" title="Cancel order"
                message={`Cancel ${order.orderNumber}? The backend will restore eligible stock. ${order.status === 'BILLED' ? 'Reconcile the external bill in PharmaCare.' : 'The order cannot be reopened.'}`}
                confirmLabel="Confirm cancellation" onConfirm={cancel} />
            </>}
            {submission.busy && <p role="status">Saving order change…</p>}
          </div>
        )}
      </div>
      <div className="order-actions"><Link className="control" to={`/orders/${order.id}/invoice`}>View order document</Link></div>
      {notice && <p role="status">{notice}</p>}
      <OrderBilling order={order} disabled={!online || unresolved || Boolean(submission.reconciliation)} send={submission.send} />
      <SubmissionFeedback submission={submission} online={online}
        nameFor={(id) => order.items.find((item) => item.productId === id)?.productNameSnapshot ?? id} />
    </div></PageContainer>
  );
}
