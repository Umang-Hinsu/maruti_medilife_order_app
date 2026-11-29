import { api } from '@/lib/api/client';
import type { Dataset } from '@/lib/db/cache';
import { customerSnapshotSchema, inventorySnapshotSchema, older } from './contracts';
import { db, indexName, markStale, putMetadata, requiredRevision, scopeFields, scoped, validMetadata, type SyncContext } from './storage';

export async function synchronizeSnapshot(dataset: Dataset, target: string, scope: SyncContext) {
  const local = await scoped(scope, 'rw', async () => {
    const row = await validMetadata(dataset, scope);
    if (row && !row.requiredRevision && !older(row.revision, target)) return { current: true as const };
    const required = await requiredRevision(dataset, scope);
    if (!required || older(required, target)) await markStale(dataset, scope, target);
    return { current: false as const, etag: row?.etag, revision: row?.revision };
  });
  if (local.current) return;

  const path = `/${dataset}/snapshot`;
  const download = (etag?: string) => api.get<unknown>(path, {
    signal: scope.signal,
    headers: etag ? { 'If-None-Match': etag } : undefined,
    validateStatus: (status) => status === 200 || status === 304,
  });
  let response = await download(local.etag);
  if (response.status === 304) {
    const accepted = await scoped(scope, 'rw', async () => {
      const row = await validMetadata(dataset, scope);
      if (!local.etag || !row || row.revision !== local.revision || older(row.revision, target)
          || (row.requiredRevision && older(row.revision, row.requiredRevision))) return false;
      await putMetadata({ ...row, requiredRevision: undefined, etag: local.etag, syncedAt: new Date().toISOString() });
      return true;
    });
    if (accepted) return;
    response = await download();
    if (response.status === 304) throw new Error('Snapshot body missing');
  }

  const inventory = dataset === 'inventory' ? inventorySnapshotSchema.parse(response.data).data : undefined;
  const customers = dataset === 'customers' ? customerSnapshotSchema.parse(response.data).data : undefined;
  const snapshot = inventory ?? customers!;
  const revision = inventory?.inventoryRevision ?? customers!.customerRevision;
  const etag = response.headers.etag;

  await scoped(scope, 'rw', async () => {
    const existing = await validMetadata(dataset, scope);
    const required = await requiredRevision(dataset, scope);
    if (existing && older(revision, existing.revision) && !existing.requiredRevision) return;
    if (older(revision, target) || (required && older(revision, required))
        || (existing && older(revision, existing.revision))) throw new Error('Older snapshot received');

    if (inventory) {
      await db.products.clear();
      await db.companies.clear();
      await db.companies.bulkPut(inventory.companies.map(indexName));
      await db.products.bulkPut(inventory.products.map(indexName));
    } else if (customers) {
      const previous = await db.customers.bulkGet(customers.customers.map(({ id }) => id));
      await db.customers.clear();
      await db.customers.bulkPut(customers.customers.map((row, index) => {
        const original = previous[index];
        return indexName(original && original.updatedAt === row.updatedAt
          ? { ...original, ...row }
          : row);
      }));
    }

    await putMetadata({
      ...scopeFields(scope), key: dataset, revision, snapshotAt: snapshot.snapshotAt,
      syncedAt: new Date().toISOString(), etag: typeof etag === 'string' ? etag : undefined,
      rowCount: inventory?.products.length ?? customers!.customers.length, companyCount: inventory?.companies.length,
    });
  });
}
