import type { OrderStatus } from '@/features/orders/contracts';

export interface BillingInformation {
  billedAt: string | null;
  billedBy: string | null;
  externalBillNumber: string | null;
  billingNotes: string | null;
}

export interface OrderStatusTransition {
  id: string;
  previousStatus: OrderStatus;
  newStatus: OrderStatus;
  changedBy: { id: string; username: string };
  changedAt: string;
  reason: string | null;
  billingReference: BillingInformation;
  orderRevision: number;
}
