import { queryClient } from '@/app/providers/query-client';
import { invalidateDashboardSummary } from '@/features/dashboard/queries';
import { applyOrderInventoryResult } from '@/lib/sync/mutations';
import { api } from '@/lib/api/client';
import type { ApiResponse } from '@/types/api';
import type { OrderMutationResult } from './contracts';

export interface OrderSubmission {
  method: 'post' | 'patch';
  path: '/orders' | `/orders/${string}`;
  body: { mutationRequestId: string } & Record<string, unknown>;
}

export const ordersKey = ['orders'] as const;

// Keep this submission in the active form for an explicit retry after an uncertain response.
export async function submitOrderMutation(submission: OrderSubmission) {
  const response = await api.request<ApiResponse<OrderMutationResult>>({
    method: submission.method,
    url: submission.path,
    data: submission.body,
  });
  const { method, path, body } = submission;
  const action = body.action;
  const updatesHistory = path.endsWith('/status') || path.endsWith('/cancel')
    || (path.endsWith('/reconcile') && action && typeof action === 'object' && 'kind' in action && action.kind === 'cancel');
  void queryClient.invalidateQueries({
    queryKey: ordersKey,
    predicate: ({ queryKey }) => {
      const [, , kind, id] = queryKey;
      return kind === 'list' || (id === response.data.data.order.id && (kind === 'detail' || kind === 'document' || (kind === 'status-history' && Boolean(updatesHistory))));
    },
  });
  if ((method === 'post' && (path === '/orders' || path.endsWith('/cancel')))
      || (method === 'patch' && path.endsWith('/status'))
      || (method === 'post' && path.endsWith('/reconcile')
        && action && typeof action === 'object' && 'kind' in action && action.kind === 'cancel')) {
    void invalidateDashboardSummary();
  }
  if (!path.endsWith('/status') && !path.endsWith('/acknowledge')) void applyOrderInventoryResult(response.data.data);
  return response.data.data;
}
