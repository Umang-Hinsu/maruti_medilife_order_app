import {
  cacheTables, catalogCache as db, indexName, ownsCache, readMetadata,
  type CacheScope, type Dataset, type DatasetMetadata,
} from '@/lib/db/cache';
import { older, revisionSchema } from './contracts';

export type SyncContext = CacheScope & { signal: AbortSignal };
export const datasets = ['inventory', 'customers'] as const;

export async function scoped<T>(scope: SyncContext, mode: 'r' | 'rw', run: () => Promise<T>) {
  return db.transaction(mode, cacheTables, async () => {
    scope.signal.throwIfAborted();
    if (!ownsCache(await db.sync_metadata.get('owner'), scope)) throw new Error('Cache ownership changed');
    scope.signal.throwIfAborted();
    const result = await run();
    scope.signal.throwIfAborted();
    return result;
  });
}

export async function validMetadata(dataset: Dataset, scope: CacheScope) {
  const metadata = await readMetadata(dataset, scope);
  return metadata?.syncedAt && revisionSchema.safeParse(metadata.revision).success ? metadata : undefined;
}

export async function requiredRevision(dataset: Dataset, scope: CacheScope) {
  const row = await db.sync_metadata.get(dataset);
  if (row && row.key !== 'owner' && ownsCache(row, scope)
      && revisionSchema.safeParse(row.requiredRevision).success) return row.requiredRevision;
}

export async function markStale(dataset: Dataset, scope: CacheScope, revision: string) {
  const saved = await requiredRevision(dataset, scope);
  const row = await validMetadata(dataset, scope);
  await putMetadata({
    ...scopeFields(scope), key: dataset, revision: row?.revision ?? '0',
    snapshotAt: row?.snapshotAt ?? '', syncedAt: row?.syncedAt ?? '', rowCount: row?.rowCount ?? -1,
    downloadedAt: row?.downloadedAt,
    companyCount: row?.companyCount, etag: row?.etag,
    requiredRevision: saved && older(revision, saved) ? saved : revision,
  });
}

export const scopeFields = ({ userId, epoch }: CacheScope) => ({ userId, epoch });

export const putMetadata = (row: DatasetMetadata) => db.sync_metadata.put(row);

export function saveDelta(metadata: DatasetMetadata, revision: string, rowCount: number) {
  return putMetadata({
    ...metadata, revision, rowCount, syncedAt: new Date().toISOString(), etag: undefined, requiredRevision: undefined,
  });
}

export { db, indexName };
