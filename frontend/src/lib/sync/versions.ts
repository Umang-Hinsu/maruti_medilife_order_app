import { api } from '@/lib/api/client';
import { versionSchema } from './contracts';

export async function fetchSyncVersions(signal?: AbortSignal) {
  const response = await api.get<unknown>('/sync/version', { signal });
  return versionSchema.parse(response.data).data;
}
