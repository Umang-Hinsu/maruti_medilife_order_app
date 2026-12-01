import { OrderStatusBadge, orderDate } from '@/features/billing/status';
import { OrderBillingDialog, StatusHistoryDialog, type BillingAction } from '@/features/billing/order-billing';
import { ArrowLeft, Ellipsis, FileText, History, Pencil, RotateCcw, XCircle } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useBeforeUnload, useBlocker, useLocation } from 'react-router';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { ConfirmationPrompt } from '@/components/ui/confirmation-dialog';
import { Button } from '@/components/ui/button';
import { useConnectivity } from '@/hooks/use-connectivity';
import { useAuth } from '@/stores/auth';
import { ProductImage } from '@/features/inventory/product-image';
import { ProductImageViewer } from '@/features/inventory/product-image-viewer';
import { useInventoryRead } from '@/features/inventory/use-inventory';
import { getCachedProductImages } from '@/lib/sync/repository';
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
  const location = useLocation();
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const cancelPrompt = useRef<HTMLDialogElement>(null);
  const cancellationRevision = useRef(order.revision);
  const [history, setHistory] = useState(false);
  const [billing, setBilling] = useState<BillingAction | undefined>(() =>
    new URLSearchParams(location.search).get('billing') === 'mark' && order.status === 'PENDING_BILLING'
      ? { mode: 'mark', revision: order.revision } : undefined);
  const list = location.state?.orderList;
  const listPath = typeof list === 'string' && /^\/(?:orders|billing)(?:\?.*)?$/.test(list) ? list : '/orders';
  const readImages = useCallback(() => getCachedProductImages(order.items.map(({ productId }) => productId)), [order.items]);
  const images = useInventoryRead(readImages, order.items.length > 0, order.id);
  const thumbnails = new Map(images?.available ? images.data.map((image) => [image.id, image]) : []);
  const userId = useAuth((state) => state.user?.id);
  const { onlineOperationsAvailable: online } = useConnectivity();
  const [notice, setNotice] = useState(() => location.state?.saved === 'created'
    ? `Order ${order.orderNumber} confirmed.`
    : location.state?.saved === 'edited' ? `Changes saved for ${order.orderNumber}.` : '');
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


  const locked = unresolved || Boolean(submission.reconciliation);
  const canChange = online && !locked;
  const canEdit = canChange && order.status !== 'CANCELLED';
  const pending = order.status === 'PENDING_BILLING';
  const documentPath = `/orders/${order.id}/invoice`;

  function openBilling(mode: BillingAction['mode']) {
    menu.current?.hidePopover();
    setBilling({ mode, revision: order.revision });
  }

  function cancel() {
    if (!canEdit) return;
    void submission.send({
      method: 'post', path: `/orders/${order.id}/cancel`,
      body: { mutationRequestId: crypto.randomUUID(), expectedOrderRevision: cancellationRevision.current },
    });
  }

  return (
    <PageContainer><ProductImageViewer><div className="order-page order-details-page">
      <header className="page-header order-record-header">
        <Link to={listPath} className="control order-icon-action" aria-label="Back to order list"><ArrowLeft size={20} aria-hidden="true" /></Link>
        <h1>Order {order.orderNumber}</h1>
        <Button className="order-icon-action" popoverTarget={menuId} aria-label="Order actions"><Ellipsis size={22} aria-hidden="true" /></Button>
        <div id={menuId} ref={menu} popover="auto" className="order-overflow" role="group" aria-label="Order actions">
          {canEdit && <Link to={`/orders/${order.id}/edit`} onClick={() => menu.current?.hidePopover()}>
            <Pencil size={17} aria-hidden="true" /> Edit order</Link>}
          <Link to={documentPath} onClick={() => menu.current?.hidePopover()}><FileText size={17} aria-hidden="true" /> View order document</Link>
          <Button onClick={() => { menu.current?.hidePopover(); setHistory(true); }}>
            <History size={17} aria-hidden="true" /> Status history</Button>
          {order.status === 'BILLED' && <Button disabled={!canChange} onClick={() => openBilling('reopen')}>
            <RotateCcw size={17} aria-hidden="true" /> Reopen for billing</Button>}
          {canEdit && <><hr /><Button className="order-destructive" onClick={() => {
            menu.current?.hidePopover();
            const prompt = cancelPrompt.current;
            if (prompt) {
              cancellationRevision.current = order.revision;
              prompt.returnValue = '';
              prompt.showModal();
            }
          }}><XCircle size={17} aria-hidden="true" /> Cancel order</Button></>}
        </div>
      </header>

      <section className="order-panel order-customer-summary" aria-label="Customer and order summary">
        <div>
          <h2>{order.customerSnapshot?.name ?? 'Customer snapshot unavailable'}</h2>
          {order.customerSnapshot?.address && <p>{order.customerSnapshot.address}</p>}
          <p><time dateTime={order.createdAt}>{orderDate(order.createdAt)}</time></p>
          {order.externalBillNumber && <p>External bill {order.externalBillNumber}</p>}
          {order.billedAt && <p>Billed {orderDate(order.billedAt)}</p>}
          {order.billingNotes && <p>Billing notes: {order.billingNotes}</p>}
          {order.notes && <p>Order notes: {order.notes}</p>}
        </div>
        <OrderStatusBadge status={order.status} />
      </section>
      {order.billingReconciliationRequired && <section className="order-warning order-reconciliation" aria-label="Billing reconciliation">
        <div><h2>External billing reconciliation required in PharmaCare.</h2>
          <p>Complete the correction in PharmaCare before acknowledging it here.</p></div>
        <Button disabled={!canChange} onClick={() => openBilling('acknowledge')}>Acknowledge reconciliation</Button>
      </section>}
      {!online && <p role="status">Order actions require a live API connection. Displayed details may be outdated.</p>}
      <div className="order-record-grid">
        <section className="order-panel" aria-labelledby="ordered-products-title">
          <h2 id="ordered-products-title">Ordered products</h2>
          <ul className="order-lines order-record-items" aria-label="Order items">{order.items.map((item) => (
            <li key={item.id}>
              <ProductImage reference={thumbnails.get(item.productId)} name={item.productNameSnapshot} />
              <div><strong>{item.productNameSnapshot}</strong>
                <p>{[item.companyNameSnapshot, item.packingSnapshot].filter(Boolean).join(' · ')}</p>
                <p>MRP {formatMrp(item.mrpSnapshot)} · Qty {item.quantity}</p>
              </div>
              <strong className="order-record-line-total">{formatMrp(item.lineTotal)}</strong>
            </li>
          ))}</ul>
        </section>
        <section className="order-panel order-record-totals" aria-label="Order totals">
          <h2>Order totals</h2>
          <dl>
            <div><dt>Distinct products</dt><dd>{new Set(order.items.map(({ productId }) => productId)).size}</dd></div>
            <div><dt>Total quantity</dt><dd>{order.totalQuantity}</dd></div>
            <div className="order-confirmed-total"><dt>Confirmed total</dt><dd>{formatMrp(order.totalAmount)}</dd></div>
          </dl>
          <div className="order-primary-actions">
            {pending && <Button className="order-primary" disabled={!canChange} onClick={() => openBilling('mark')}>Mark as billed</Button>}
            <Link className={pending ? 'control' : 'control order-primary'} to={documentPath}>View order document</Link>
          </div>
          {submission.busy && <p role="status">Saving order change…</p>}
        </section>
      </div>
      {notice && <p className="order-identifier" role="status">{notice}</p>}
      <ConfirmationPrompt ref={cancelPrompt} title="Cancel order"
        message={`Cancel ${order.orderNumber}? You cannot undo cancellation in the app. The backend will restore eligible stock.${order.status === 'BILLED' ? ' Reconcile the external bill in PharmaCare.' : ''}`}
        confirmLabel="Confirm cancellation" confirmClass="order-destructive" onConfirm={cancel} />
      {billing && <OrderBillingDialog order={order} action={billing} disabled={!canChange} send={submission.send} close={() => setBilling(undefined)} />}
      {history && <StatusHistoryDialog orderId={order.id} close={() => setHistory(false)} />}
      <SubmissionFeedback submission={submission} online={online}
        nameFor={(id) => order.items.find((item) => item.productId === id)?.productNameSnapshot ?? id} />
    </div></ProductImageViewer></PageContainer>
  );
}
