import { api } from '@/lib/api/client';
import type { Dataset } from '@/lib/db/cache';
import { cacheableVariant, clearProductImageCaches, invalidateProductImages } from '@/lib/pwa/image-cache';
import { customerSnapshotSchema, inventorySnapshotSchema, older } from './contracts';
import { db, indexName, markStale, putMetadata, requiredRevision, scopeFields, scoped, validMetadata, type SyncContext } from './storage';

export async function synchronizeSnapshot(dataset: Dataset, target: string, scope: SyncContext, expectedReset?: string) {
  const local = await scoped(scope, 'rw', async () => {
    const row = await validMetadata(dataset, scope);
    const resetPending = Boolean(expectedReset && older(row?.resetRevision ?? '0', expectedReset));
    if (row && !resetPending && !row.requiredRevision && !older(row.revision, target)) return { current: true as const };
    const required = await requiredRevision(dataset, scope);
    if (!required || older(required, target)) await markStale(dataset, scope, target);
    return { current: false as const, etag: resetPending ? undefined : row?.etag, revision: row?.revision };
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
  if (expectedReset && older(inventory?.resetRevision ?? '0', expectedReset)) throw new Error('Inventory reset marker missing');
  const customers = dataset === 'customers' ? customerSnapshotSchema.parse(response.data).data : undefined;
  const snapshot = inventory ?? customers!;
  const revision = inventory?.inventoryRevision ?? customers!.customerRevision;
  const etag = response.headers.etag;

  const changes = await scoped(scope, 'rw', async () => {
    const existing = await validMetadata(dataset, scope);
    const required = await requiredRevision(dataset, scope);
    if (existing && older(revision, existing.revision) && !existing.requiredRevision) return;
    if (older(revision, target) || (required && older(revision, required))
        || (existing && older(revision, existing.revision))) throw new Error('Older snapshot received');

    const reset = Boolean(inventory?.resetRevision && older(existing?.resetRevision ?? '0', inventory.resetRevision));
    const obsolete = [];
    if (inventory) {
      const currentById = new Map(inventory.products.map((product) => [product.id, product]));
      const currentImages = new Set(inventory.products.map((product) => cacheableVariant(product)));
      for (const product of await db.products.toArray()) {
        const published = currentById.get(product.id);
        const previous = cacheableVariant(product);
        if (published && previous && !currentImages.has(previous)) obsolete.push(product);
      }
      await db.products.clear();
      await db.companies.clear();
      await db.companies.bulkPut(inventory.companies.map(indexName));
      await db.products.bulkPut(inventory.products.map(indexName));
    } else if (customers) {
      await db.customers.clear();
      await db.customers.bulkPut(customers.customers.map(indexName));
    }

    const downloadedAt = new Date().toISOString();
    await putMetadata({
      ...scopeFields(scope), key: dataset, revision, snapshotAt: snapshot.snapshotAt,
      syncedAt: downloadedAt, downloadedAt, etag: typeof etag === 'string' ? etag : undefined,
      rowCount: inventory?.products.length ?? customers!.customers.length, companyCount: inventory?.companies.length,
      ...(inventory ? { resetRevision: inventory.resetRevision ?? existing?.resetRevision } : {}),
    });
    return { obsolete, reset };
  });
  if (!changes || scope.signal.aborted) return;
  if (changes.reset) await clearProductImageCaches().catch(() => {});
  else if (changes.obsolete.length) await invalidateProductImages(changes.obsolete).catch(() => {});
}
