import { api } from '@/lib/api/client';
import { queryClient } from '@/app/providers/query-client';
import { applyCustomerResult } from '@/lib/sync/mutations';
import type { ApiResponse, Paginated } from '@/types/api';
import type { Customer, CustomerSummary } from './contracts';
import type { CustomerInput } from './validation';

export interface DuplicateWarning {
  code: 'POSSIBLE_DUPLICATE_CUSTOMER';
  message: string;
  truncated: boolean;
  matches: { id: string; active: boolean; fields: string[] }[];
}
interface MutationResponse extends ApiResponse<Customer> {
  previousCustomerRevision: string;
  customerRevision: string;
  warnings?: DuplicateWarning[];
}

const customerKey = ['customers'] as const;

export function inactiveCustomers(userId: string, page: number) {
  return {
    queryKey: [...customerKey, userId, 'inactive', page],
    queryFn: async ({ signal }: { signal: AbortSignal }) =>
      (await api.get<Paginated<CustomerSummary>>('/customers', { signal, params: { active: 'false', page } })).data,
  };
}

export function customerDetail(userId: string, id: string) {
  return {
    queryKey: [...customerKey, userId, 'detail', id],
    queryFn: async ({ signal }: { signal: AbortSignal }) =>
      (await api.get<ApiResponse<Customer>>(`/customers/${id}`, { signal })).data.data,
  };
}

type CustomerAction =
  | { kind: 'create'; input: CustomerInput }
  | { kind: 'edit'; id: string; input: Partial<CustomerInput> }
  | { kind: 'deactivate' | 'restore'; id: string };

export async function mutateCustomer(action: CustomerAction) {
  const response = action.kind === 'create'
    ? await api.post<MutationResponse>('/customers', action.input)
    : action.kind === 'edit'
      ? await api.patch<MutationResponse>(`/customers/${action.id}`, action.input)
      : action.kind === 'restore'
        ? await api.patch<MutationResponse>(`/customers/${action.id}/restore`)
        : await api.delete<MutationResponse>(`/customers/${action.id}`);
  await applyCustomerResult(response.data);
  void queryClient.invalidateQueries({ queryKey: customerKey });
  return response.data;
}
