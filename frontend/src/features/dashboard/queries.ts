import { queryOptions, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { z } from 'zod';
import { queryClient } from '@/app/providers/query-client';
import { useConnectivity } from '@/hooks/use-connectivity';
import { api } from '@/lib/api/client';
import { useAuth } from '@/stores/auth';

const count = z.number().int().nonnegative();
const summary = z.object({ totalBills: count, pendingBilling: count, billed: count })
  .refine((data) => data.totalBills === data.pendingBilling + data.billed);

export const dashboardSummaryKey = ['dashboard', 'summary'] as const;

export function invalidateDashboardSummary() {
  return queryClient.invalidateQueries({ queryKey: dashboardSummaryKey });
}

export function dashboardSummaryOptions(userId: string) {
  return queryOptions({
    queryKey: [...dashboardSummaryKey, userId],
    queryFn: async ({ signal }) => {
      const response = await api.get<unknown>('/dashboard/summary', { signal });
      return z.object({ data: summary }).parse(response.data).data;
    },
    refetchOnWindowFocus: true,
  });
}

export function useDashboardSummary() {
  const userId = useAuth((state) => state.user?.id);
  const { browserOnline } = useConnectivity();
  useEffect(() => {
    if (!browserOnline && userId) {
      void queryClient.invalidateQueries({ queryKey: [...dashboardSummaryKey, userId], refetchType: 'none' });
    }
  }, [browserOnline, userId]);

  return useQuery({ ...dashboardSummaryOptions(userId ?? ''), enabled: Boolean(userId) && browserOnline });
}
