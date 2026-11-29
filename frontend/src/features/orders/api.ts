import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { api } from '@/lib/api/client';
import { useConnectivity } from '@/hooks/use-connectivity';
import { useAuth } from '@/stores/auth';
import type { ApiResponse } from '@/types/api';
import type { OrderDetail } from './contracts';
import { ordersKey } from './mutations';

export function useOrderDetail(enabled = true) {
  const id = (useParams().id ?? '').toLowerCase();
  const userId = useAuth((state) => state.user?.id);
  const { browserOnline } = useConnectivity();
  return useQuery({
    queryKey: [...ordersKey, userId, 'detail', id],
    enabled: Boolean(enabled && id && userId && browserOnline),
    queryFn: async ({ signal }) => (await api.get<ApiResponse<OrderDetail>>(`/orders/${encodeURIComponent(id)}`, { signal })).data.data,
  });
}
