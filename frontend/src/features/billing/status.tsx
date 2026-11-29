import type { OrderStatus } from '@/features/orders/contracts';

export const orderStatusLabels: Record<OrderStatus, string> = {
  PENDING_BILLING: 'Pending Billing', BILLED: 'Billed', CANCELLED: 'Cancelled',
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <strong className="order-status" data-status={status}>{orderStatusLabels[status]}</strong>;
}

export function orderDate(timestamp: string) {
  return new Date(timestamp).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
}
