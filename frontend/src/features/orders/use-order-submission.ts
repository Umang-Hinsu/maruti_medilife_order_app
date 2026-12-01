import { useRef, useState } from 'react';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { z } from 'zod';
import { queryClient } from '@/app/providers/query-client';
import { ApiError } from '@/lib/api/error';
import { refreshCaches } from '@/lib/sync/service';
import { ordersKey, submitOrderMutation, type OrderSubmission } from './mutations';
import type { OrderDetail } from './contracts';

const reconciliationSchema = z.object({
  stockImportGeneration: z.string().regex(/^\d+$/),
  orderRevision: z.number().int().positive(),
  products: z.array(z.object({
    productId: z.uuid(), quantity: z.number().int().positive(), automaticRestoreQuantity: z.number().int().nonnegative(),
  })).min(1),
});

type Reconciliation = { request: OrderSubmission } & z.infer<typeof reconciliationSchema>;
type Conflict = { code: string; details?: unknown; message: string };

export function useOrderSubmission(onSuccess: (order: OrderDetail, request: OrderSubmission) => void) {
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState<OrderSubmission>();
  const [reconciliation, setReconciliation] = useState<Reconciliation>();
  const [error, setError] = useState<Conflict>();
  const submitting = useRef(false);
  usePwaUpdateGuard(Boolean(busy || uncertain || reconciliation));

  async function send(request: OrderSubmission) {
    if (submitting.current || !navigator.onLine) return;
    submitting.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const response = await submitOrderMutation(request);
      setUncertain(undefined);
      setReconciliation(undefined);
      onSuccess(response.order, request);
    } catch (failure) {
      const api = failure instanceof ApiError ? failure : undefined;
      if (!api || ['TIMEOUT', 'NETWORK_ERROR', 'REQUEST_FAILED'].includes(api.code) || (api.status ?? 0) >= 500) {
        setUncertain(request);
        return;
      }
      if (api.code === 'OFFLINE' || api.code === 'SESSION_CHANGED') {
        setError({ code: api.code, message: 'A live session and API connection are required.' });
        return;
      }
      if (uncertain && [401, 403, 429].includes(api.status ?? 0)) {
        setError({ code: api.code, message: 'The original outcome is still unknown. Restore the session or connection and retry.' });
        return;
      }
      setUncertain(undefined);
      const assessment = reconciliationSchema.safeParse(api.details);
      if (['STOCK_RECONCILIATION_REQUIRED', 'RECONCILIATION_MISMATCH'].includes(api.code) && assessment.success) {
        const original = reconciliation?.request ?? request;
        setReconciliation({ request: original, ...assessment.data });
        return;
      }
      setReconciliation(undefined);
      setError({ code: api.code, details: api.details, message: api.message });
      if (api.code === 'ORDER_VERSION_CONFLICT') void queryClient.invalidateQueries({ queryKey: ordersKey });
      if (['INSUFFICIENT_STOCK', 'PRICE_CHANGED', 'CUSTOMER_INACTIVE', 'PRODUCT_INACTIVE', 'PRODUCT_NOT_FOUND'].includes(api.code)) {
        await refreshCaches();
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function reconcile(reason: string, restorations: { productId: string; quantity: number }[]) {
    if (!reconciliation || uncertain) return;
    const { request, orderRevision, stockImportGeneration } = reconciliation;
    const { items, notes, cancellationReason } = request.body;
    const cancel = request.path.endsWith('/cancel');
    const path = cancel ? request.path.slice(0, -'/cancel'.length) : request.path;
    return send({
      method: 'post',
      path: `${path}/reconcile` as OrderSubmission['path'],
      body: {
        mutationRequestId: crypto.randomUUID(),
        expectedOrderRevision: orderRevision,
        expectedStockImportGeneration: stockImportGeneration,
        reason, restorations,
        action: cancel ? { kind: 'cancel', cancellationReason } : { kind: 'edit', changes: { items, notes } },
      },
    });
  }

  return { busy, error, uncertain, reconciliation, send, reconcile, dismissReconciliation: () => setReconciliation(undefined) };
}

