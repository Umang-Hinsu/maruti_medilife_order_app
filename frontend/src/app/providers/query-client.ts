import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api/error';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      networkMode: 'always',
      retry: (count, error) => count < 1 && error instanceof ApiError
        && (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT' || [502, 503, 504].includes(error.status ?? 0)),
    },
    mutations: { retry: false, networkMode: 'always' },
  },
});
