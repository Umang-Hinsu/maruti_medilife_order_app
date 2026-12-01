import { customerDeltaSchema, imageDeltaSchema, importDeltaSchema, older, orderDeltaSchema } from './contracts';
import { synchronizeSnapshot } from './snapshots';
import { currentSyncScope, recoverDataset, refreshCaches, useCacheSync } from './service';
import { db, indexName, markStale, saveDelta, scoped, validMetadata } from './storage';
import type { Dataset, DatasetMetadata } from '@/lib/db/cache';
import { cacheableVariant, invalidateProductImages } from '@/lib/pwa/image-cache';
import type { ImageReference } from '@/features/inventory/presentation';

async function applyDelta(
  dataset: Dataset, previous: string, revision: string,
  update: (metadata: DatasetMetadata) => Promise<number | undefined>,
  recover = recoverDataset,
  afterCommit?: () => void,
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
      if (recover === recoverDataset) useCacheSync.setState({ status: 'stale' });
      await recover(dataset, scope);
    } else {
      if (!scope.signal.aborted) afterCommit?.();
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
      if (recover === recoverDataset) useCacheSync.setState({ status: 'stale' });
      if (recover === recoverDataset) await refreshCaches();
      else await recover(dataset, scope).catch(() => undefined);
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
  const { id, imagePath, imageUrl, imageVersion, imageUpdatedAt, previousInventoryRevision, inventoryRevision } = parsed.data;
  let obsolete: ImageReference | undefined;
  await applyDelta('inventory', previousInventoryRevision, inventoryRevision, async ({ rowCount }) => {
    const product = await db.products.get(id);
    if (!product) return;
    if (imageVersion === undefined || imageUrl === undefined || imageUpdatedAt === undefined) return;
    const next = { ...product, imagePath, imageUrl, imageVersion, imageUpdatedAt };
    const previous = cacheableVariant(product);
    if (previous && previous !== cacheableVariant(next)
      && !await db.products.filter((row) => row.id !== id && cacheableVariant(row) === previous).first()) obsolete = product;
    await db.products.put(next);
    return rowCount;
  }, async (dataset, scope) => {
    obsolete = undefined;
    await synchronizeSnapshot(dataset, inventoryRevision, scope).catch(() => undefined);
  }, () => {
    if (obsolete) void invalidateProductImages([obsolete]).catch(() => {});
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
