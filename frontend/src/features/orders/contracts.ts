import type { BillingInformation } from '@/features/billing/contracts';
import type { Customer } from '@/features/customers/contracts';
import type { InventoryRevision } from '@/types/api';

export type OrderStatus = 'PENDING_BILLING' | 'BILLED' | 'CANCELLED';
type OrderCustomerSnapshot = Pick<Customer, 'name' | 'contactPerson' | 'mobile' | 'address' | 'city' | 'gstin'>;

export interface Order extends BillingInformation {
  id: string;
  orderNumber: string;
  customerId: string;
  createdBy: string;
  status: OrderStatus;
  customerSnapshot: OrderCustomerSnapshot | null;
  totalQuantity: string;
  totalAmount: string;
  notes: string | null;
  revision: number;
  stockImportGeneration: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  billingReconciliationRequired: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  quantity: number;
  productNameSnapshot: string;
  companyNameSnapshot: string;
  packingSnapshot: string;
  mrpSnapshot: string;
  lineTotal: string;
}

export interface OrderDetail extends Order { items: OrderItem[] }
export interface OrderMutationResult {
  order: OrderDetail;
  previousInventoryRevision: InventoryRevision;
  inventoryRevision: InventoryRevision;
  affectedProducts: { productId: string; stockQuantity: number; active: boolean }[];
}
