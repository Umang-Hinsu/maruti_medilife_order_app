import { customerDeltaSchema, imageDeltaSchema, importDeltaSchema, older, orderDeltaSchema } from './contracts';
import { currentSyncScope, recoverDataset, refreshCaches, useCacheSync } from './service';
import { db, indexName, markStale, saveDelta, scoped, validMetadata } from './storage';
import type { Dataset, DatasetMetadata } from '@/lib/db/cache';

async function applyDelta(
  dataset: Dataset, previous: string, revision: string,
  update: (metadata: DatasetMetadata) => Promise<number | undefined>,
) {
  const scope = currentSyncScope();
  if (!scope) return;
  try {
    const applied = await scoped(scope, 'rw', async () => {
      const row = await validMetadata(dataset, scope);
      if (row && !older(row.revision, revision)) return true;
      if (row && !row.requiredRevision && row.revision === previous && !older(revision, previous)) {
        const count = await update(row);
        if (count !== undefined) {
          await saveDelta(row, revision, count);
          return true;
        }
      }
      await markStale(dataset, scope, revision);
      return false;
    });
    if (!applied) {
      useCacheSync.setState({ status: 'stale' });
      await recoverDataset(dataset, scope);
    } else {
      const metadata = await scoped(scope, 'r', () => validMetadata(dataset, scope));
      if (metadata) {
        useCacheSync.setState(dataset === 'inventory'
          ? { inventorySyncedAt: metadata.syncedAt }
          : { customersSyncedAt: metadata.syncedAt });
      }
    }
  } catch {
    // The backend already committed the mutation. Storage errors must not turn it into a failed submission.
    if (!scope.signal.aborted) {
      useCacheSync.setState({ status: 'stale' });
      await refreshCaches();
    }
  }
}

export async function applyOrderInventoryResult(result: unknown) {
  const parsed = orderDeltaSchema.safeParse(result);
  if (!parsed.success) return refreshCaches();
  const { previousInventoryRevision, inventoryRevision, affectedProducts } = parsed.data;
  return applyDelta('inventory', previousInventoryRevision, inventoryRevision, async ({ rowCount }) => {
    const ids = affectedProducts.map(({ productId }) => productId);
    if (ids.length === 0 || new Set(ids).size !== ids.length) return;
    const existing = await db.products.bulkGet(ids);
    if (affectedProducts.some(({ active }, index) => active && !existing[index])) return;
    const deletions: string[] = [];
    const updates = affectedProducts.flatMap(({ productId, stockQuantity, active }, index) => {
      const product = existing[index];
      if (!product) return [];
      if (active) return [{ ...product, stockQuantity }];
      deletions.push(productId);
      return [];
    });
    await db.products.bulkDelete(deletions);
    await db.products.bulkPut(updates);
    return rowCount - deletions.length;
  });
}

export async function applyProductImageResult(result: unknown) {
  const parsed = imageDeltaSchema.safeParse(result);
  if (!parsed.success) return refreshCaches();
  const { id, imagePath, previousInventoryRevision, inventoryRevision } = parsed.data;
  return applyDelta('inventory', previousInventoryRevision, inventoryRevision, async ({ rowCount }) => {
    const product = await db.products.get(id);
    if (!product) return;
    await db.products.put({ ...product, imagePath });
    return rowCount;
  });
}

export async function applyImportResult(result: unknown) {
  const parsed = importDeltaSchema.safeParse(result);
  if (!parsed.success) return refreshCaches();
  return applyDelta('inventory', parsed.data.baseRevision, parsed.data.inventoryRevision, async () => undefined);
}

export async function applyCustomerResult(result: unknown) {
  const parsed = customerDeltaSchema.safeParse(result);
  if (!parsed.success) return refreshCaches();
  const { data, previousCustomerRevision, customerRevision } = parsed.data;
  return applyDelta('customers', previousCustomerRevision, customerRevision, async ({ rowCount }) => {
    const exists = Boolean(await db.customers.get(data.id));
    if (data.active) {
      await db.customers.put(indexName(data));
      return rowCount + Number(!exists);
    }
    await db.customers.delete(data.id);
    return rowCount - Number(exists);
  });
}
