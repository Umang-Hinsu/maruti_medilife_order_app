import { useEffect, useRef, useState, type FormEvent } from 'react';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { FormInput } from '@/components/ui/form-input';
import { useConnectivity } from '@/hooks/use-connectivity';
import { useAuth } from '@/stores/auth';
import { api } from '@/lib/api/client';
import type { Paginated } from '@/types/api';
import type { OrderDetail } from '@/features/orders/contracts';
import type { OrderSubmission } from '@/features/orders/mutations';
import { ordersKey } from '@/features/orders/mutations';
import { OrderStatusBadge, orderDate } from './status';
import type { OrderStatusTransition } from './contracts';

export type BillingAction = { mode: 'mark' | 'reopen' | 'acknowledge'; revision: number };

export function OrderBillingDialog({ order, action, disabled, send, close }: {
  order: OrderDetail; action: BillingAction; disabled: boolean;
  send: (request: OrderSubmission) => Promise<void>; close: () => void;
}) {
  const [error, setError] = useState('');
  const { mode } = action;
  usePwaUpdateGuard(true);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    if (action.revision !== order.revision) { setError('This order changed. Close this form and review the current order.'); return; }
    const form = new FormData(event.currentTarget);
    const reason = String(form.get('reason') ?? '').trim();
    const externalBillNumber = String(form.get('number') ?? '').trim();
    const billingNotes = String(form.get('notes') ?? '').trim();
    const hasControl = [...externalBillNumber].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
    if (hasControl || externalBillNumber.length > 120 || [reason, billingNotes].some((value) => value.length > 1000 || value.includes('\0'))
        || (mode === 'acknowledge' && !reason)) {
      setError('Review the bill number, notes, and reason before confirming.');
      return;
    }
    const body = { mutationRequestId: crypto.randomUUID(), expectedOrderRevision: action.revision };
    dialog.current?.close();
    void send(mode === 'acknowledge' ? {
      method: 'post', path: `/orders/${order.id}/billing-reconciliation/acknowledge`, body: { ...body, reason },
    } : {
      method: 'patch', path: `/orders/${order.id}/status`, body: mode === 'mark' ? {
        ...body, targetStatus: 'BILLED', ...(externalBillNumber ? { externalBillNumber } : {}),
        ...(billingNotes ? { billingNotes } : {}),
      } : { ...body, targetStatus: 'PENDING_BILLING', ...(reason ? { reason } : {}) },
    });
  }

  return <dialog ref={dialog} className="confirmation-dialog order-billing-dialog" aria-labelledby="billing-action-title" onClose={close}>
      <form className="billing-form" onSubmit={confirm}
      aria-label={mode === 'mark' ? 'Mark as billed' : mode === 'reopen' ? 'Reopen for billing' : 'Acknowledge reconciliation'}>
      <h3 id="billing-action-title">{mode === 'mark' ? `Mark ${order.orderNumber} as billed` : mode === 'reopen'
        ? `Reopen ${order.orderNumber} for billing` : `Acknowledge external correction for ${order.orderNumber}`}</h3>
      {order.customerSnapshot?.name && <p>{order.customerSnapshot.name}</p>}
      <p>{mode === 'mark' ? 'Confirm that you completed billing manually in PharmaCare.'
        : mode === 'reopen' ? 'The order will return to Pending Billing. Past billing references will remain available.'
        : 'Confirm that the required corrections were completed manually in PharmaCare.'}</p>
      {mode === 'mark' ? <>
        <FormInput label="External PharmaCare bill number" name="number" maxLength={120} />
        <FormInput label="Billing notes" name="notes" maxLength={1000} />
      </> : <FormInput label="Reason" name="reason" maxLength={1000} required={mode === 'acknowledge'} />}
      {error && <p role="alert">{error}</p>}
      <div className="order-actions"><Button onClick={() => dialog.current?.close()}>Close billing form</Button>
        <Button type="submit" className="order-primary" disabled={disabled}>
          {mode === 'mark' ? 'Confirm billed status' : mode === 'reopen' ? 'Confirm reopening' : 'Confirm acknowledgement'}
        </Button></div>
      </form>
    </dialog>;
}

export function StatusHistoryDialog({ orderId, close }: { orderId: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return <dialog ref={dialog} className="confirmation-dialog order-history-dialog" aria-labelledby="status-history-title" onClose={close}>
    <h2 id="status-history-title">Status history</h2>
    <StatusHistory orderId={orderId} />
    <div className="dialog-actions"><Button onClick={() => dialog.current?.close()}>Close</Button></div>
  </dialog>;
}

function StatusHistory({ orderId }: { orderId: string }) {
  const userId = useAuth((state) => state.user?.id);
  const [page, setPage] = useState(1);
  const { browserOnline } = useConnectivity();
  const query = useQuery({
    queryKey: [...ordersKey, userId, 'status-history', orderId, page],
    enabled: browserOnline && Boolean(userId),
    queryFn: async ({ signal }) => (await api.get<Paginated<OrderStatusTransition>>(
      `/orders/${orderId}/status-history`, { signal, params: { page, limit: 25 } },
    )).data,
  });
  return <section aria-label="Order status history">
    {!browserOnline && <p role="status">Connect to refresh status history.</p>}
    {query.isFetching && <p role="status">Loading status history…</p>}
    {query.isError && <p role="alert">Could not load status history. <Button onClick={() => void query.refetch()}>Retry</Button></p>}
    {query.data?.data.length === 0 && <p>No status transitions on this page.</p>}
    <ol className="order-lines">{query.data?.data.map((entry) => <li key={entry.id}>
      <p><OrderStatusBadge status={entry.previousStatus} /> → <OrderStatusBadge status={entry.newStatus} /></p>
      <p>{orderDate(entry.changedAt)} · {entry.changedBy.username} · Revision {entry.orderRevision}</p>
      {entry.reason && <p>Reason: {entry.reason}</p>}
      {entry.billingReference.externalBillNumber && <p>External bill {entry.billingReference.externalBillNumber}</p>}
      {entry.billingReference.billingNotes && <p>Billing notes: {entry.billingReference.billingNotes}</p>}
    </li>)}</ol>
    {(page > 1 || query.data?.pagination.hasMore) && <div className="order-actions">
      <Button disabled={page === 1 || query.isFetching} onClick={() => setPage(page - 1)}>Previous transitions</Button>
      <Button disabled={!query.data?.pagination.hasMore || query.isFetching} onClick={() => setPage(page + 1)}>Next transitions</Button>
    </div>}
  </section>;
}

