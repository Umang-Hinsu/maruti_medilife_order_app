import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/lib/api/client';
import { useAuth } from '@/stores/auth';
import { ordersKey } from '../mutations';
import { useOrderDetail } from '../api';

const text = z.string().nullable();
const money = z.string().regex(/^\d+\.\d{2}$/);
const documentSchema = z.object({
  businessName: z.string().min(1),
  documentType: z.literal('ORDER_DOCUMENT'),
  officialTaxInvoice: z.literal(false),
  orderNumber: z.string().min(1),
  orderDate: z.iso.datetime({ offset: true }),
  customer: z.object({ name: z.string(), contactPerson: text, mobile: text, address: text, city: text, gstin: text }).nullable(),
  items: z.array(z.object({
    productName: z.string().min(1), companyName: z.string(), packing: z.string(), quantity: z.number().int().positive(),
    mrp: money, lineTotal: money,
  })).min(1),
  totalQuantity: z.string().regex(/^[1-9]\d*$/),
  totalAmount: money,
  status: z.enum(['PENDING_BILLING', 'BILLED', 'CANCELLED']),
  externalBillNumber: text,
  orderRevision: z.number().int().positive(),
  billingReconciliationRequired: z.boolean(),
});

export type OrderDocument = z.infer<typeof documentSchema>;
export const documentStaleTime = 30_000;

export function useOrderDocument(id: string, online: boolean) {
  const user = useAuth((state) => state.user?.id);
  const validId = z.uuid().safeParse(id).success;
  const detail = useOrderDetail(false);
  const canonicalId = id.toLowerCase();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!online && user && validId) {
      void queryClient.invalidateQueries({ queryKey: [...ordersKey, user, 'document', canonicalId], refetchType: 'none' });
    }
  }, [online, user, validId, canonicalId, queryClient]);
  const query = useQuery({
    queryKey: [...ordersKey, user, 'document', canonicalId],
    enabled: Boolean(user && validId && online),
    staleTime: documentStaleTime,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const response = await api.get<unknown>(`/orders/${encodeURIComponent(canonicalId)}/invoice`, { signal });
      return z.object({ data: documentSchema }).parse(response.data).data;
    },
  });
  const newerRevisionKnown = Boolean(detail.data && query.data && detail.data.revision > query.data.orderRevision);
  return { query, validId, newerRevisionKnown };
}
