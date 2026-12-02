import { createHash, randomUUID } from 'node:crypto';
import { and, asc, count, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { readInventoryState, type InventoryDatabase } from '../../db/inventory-state.js';
import { companies, inventoryState, products, productImageMutations as journal } from '../../db/schema/index.js';
import { ProductImageError } from './image-error.js';
import type { ValidatedWebp } from './image-validation.js';
import { productImageStorage } from './imagekit.service.js';

type Row = typeof journal.$inferSelect;
type FileReference = NonNullable<Row['cleanupFile']>;
type Storage = typeof productImageStorage;
type Mutation = { id: string; version: string; image?: ValidatedWebp };
const expiredAfter = 15 * 60_000;
const leaseMs = 90_000;
const pending = () => new ProductImageError(503, 'IMAGE_MUTATION_PENDING', 'The upload outcome is pending. Retry the same operation.');
const conflict = () => new ProductImageError(409, 'IMAGE_VERSION_CONFLICT', 'The saved image changed. Refresh and review before trying again.');
const abandoned = () => new ProductImageError(409, 'IMAGE_UPLOAD_UNRESOLVED', 'The upload could not be verified. Review the saved image before starting another upload.');

export function createImageMutations<T extends PgQueryResultHKT>(
  getDb: () => InventoryDatabase<T>, storage: Storage = productImageStorage, clock = () => new Date(),
) {
  const locked = <R>(run: (tx: InventoryDatabase<T>, state: Awaited<ReturnType<typeof readInventoryState>>) => Promise<R>) =>
    getDb().transaction(async (tx) => run(tx, await readInventoryState(tx, true)), { isolationLevel: 'read committed' });

  async function currentProduct(tx: InventoryDatabase<T>, id: string) {
    const [row] = await tx.select({
      imageFileId: products.imageFileId, imageUrl: products.imageUrl, imagePath: products.imagePath,
      imageVersion: products.imageVersion, imageUpdatedAt: products.imageUpdatedAt,
    }).from(products).innerJoin(companies, eq(companies.id, products.companyId))
      .where(and(eq(products.id, id), eq(products.active, true), eq(companies.active, true)));
    return row;
  }

  async function finish(tx: InventoryDatabase<T>, state: Awaited<ReturnType<typeof readInventoryState>>,
    operation: Pick<Row, 'id' | 'productId'>, previous: NonNullable<Awaited<ReturnType<typeof currentProduct>>>, file?: FileReference) {
    const now = clock();
    const changed = Boolean(file || previous.imageFileId || previous.imagePath !== null);
    const version = previous.imageVersion + (changed ? 1n : 0n);
    const revision = state.revision + (changed ? 1n : 0n);
    const imageUpdatedAt = changed ? now : previous.imageUpdatedAt;
    const imageUrl = file?.imageUrl ?? null;
    if (changed) {
      await tx.update(products).set({ imagePath: null, imageUrl, imageFileId: file?.imageFileId ?? null,
        imageVersion: version, imageUpdatedAt, updatedAt: now }).where(eq(products.id, operation.productId));
      await tx.update(inventoryState).set({ revision, updatedAt: now }).where(eq(inventoryState.id, state.id));
    }
    const result = { id: operation.productId, imagePath: null, imageUrl, imageVersion: version.toString(),
      imageUpdatedAt: imageUpdatedAt?.toISOString() ?? null, previousInventoryRevision: state.revision.toString(), inventoryRevision: revision.toString() };
    const cleanupFile = previous.imageFileId && previous.imageUrl
      ? { productId: operation.productId, imageFileId: previous.imageFileId, imageUrl: previous.imageUrl } : null;
    await tx.update(journal).set({ status: 'done', result, leaseUntil: null, leaseId: null, cleanupFile,
      cleanupAfter: cleanupFile ? now : null }).where(eq(journal.id, operation.id));
    return result;
  }

  function failOperation(operation: Row, error: ProductImageError, file?: FileReference) {
    return locked(async (tx) => {
      await tx.update(journal).set({ status: 'failed', failure: { status: error.status, code: error.code, message: error.message },
        leaseUntil: null, leaseId: null, cleanupFile: file ?? null,
        cleanupAfter: error.code === 'IMAGE_UPLOAD_REJECTED' ? null : clock() })
        .where(and(eq(journal.id, operation.id), eq(journal.status, 'uploading'), eq(journal.leaseId, operation.leaseId!)));
      const [record] = await tx.select({ result: journal.result }).from(journal).where(eq(journal.id, operation.id));
      return record?.result;
    });
  }

  async function cleanup(limit = 5, onlyId?: string) {
    const outcome = { processed: 0, deleted: 0, pending: 0 };
    for (let i = 0; i < Math.min(limit, 10); i++) {
      const job = await locked(async (tx) => {
        const now = clock();
        const [job] = await tx.select().from(journal).where(and(
          onlyId ? eq(journal.id, onlyId) : undefined,
          or(isNull(journal.leaseUntil), lte(journal.leaseUntil, now)),
          or(lte(journal.cleanupAfter, now), and(eq(journal.status, 'uploading'), lte(journal.createdAt, new Date(now.getTime() - expiredAfter)))),
        )).orderBy(asc(journal.cleanupAfter), asc(journal.createdAt)).limit(1);
        if (!job) return;
        const leaseId = randomUUID();
        await tx.update(journal).set({ leaseId, leaseUntil: new Date(now.getTime() + leaseMs) }).where(eq(journal.id, job.id));
        return { ...job, leaseId };
      });
      if (!job) break;
      outcome.processed++;
      let resolved = false;
      let nextCheckMs = 60_000;
      try {
        const file = job.cleanupFile ?? (job.imageId && job.managedPath ? await storage.lookup(job.productId, job.imageId, job.managedPath) : undefined);
        if (file) {
          const safe = await locked(async (tx) => {
            const [used] = await tx.select({ id: products.id }).from(products)
              .where(or(eq(products.imageFileId, file.imageFileId), eq(products.imageUrl, file.imageUrl))).limit(1);
            const [pendingAssignment] = await tx.select({ id: journal.id }).from(journal)
              .where(and(sql`right(${file.imageUrl}::text, length(${journal.managedPath})) = ${journal.managedPath}`, eq(journal.status, 'uploading'))).limit(1);
            // The claimed expired operation cannot be assigned while the cleanup lease is held.
            return !used && (!pendingAssignment || pendingAssignment.id === job.id);
          });
          if (safe) { await storage.delete(file); resolved = true; outcome.deleted++; }
        } else nextCheckMs = 24 * 60 * 60_000; // Keep probing for late, previously invisible uploads.
      } catch {
        // Keep the durable job eligible for retry without exposing provider errors.
      }
      const failure = abandoned();
      await locked(async (tx) => {
        await tx.update(journal).set({
          ...(job.status === 'uploading' ? { status: 'failed' as const,
            failure: { status: failure.status, code: failure.code, message: failure.message } } : {}),
          leaseUntil: null, leaseId: null,
          cleanupAfter: resolved ? null : new Date(clock().getTime() + nextCheckMs),
        }).where(and(eq(journal.id, job.id), eq(journal.leaseId, job.leaseId)));
      });
      if (!resolved) outcome.pending++;
    }
    return outcome;
  }

  async function mutate(actorId: string, productId: string, input: Mutation) {
    const checksum = createHash('sha256').update(JSON.stringify([productId, input.version, input.image ? 'upload' : 'remove']));
    if (input.image) checksum.update(input.image.bytes);
    const payloadHash = checksum.digest('hex');
    const reserved = await locked(async (tx, state) => {
      const [record] = await tx.select().from(journal).where(eq(journal.id, input.id));
      const now = clock();
      const leaseId = randomUUID();
      const leaseUntil = new Date(now.getTime() + leaseMs);
      if (record) {
        if (record.actorId !== actorId || record.payloadHash !== payloadHash) {
          throw new ProductImageError(409, 'IDEMPOTENCY_CONFLICT', 'This request ID was already used for a different operation.');
        }
        if (record.result) return { result: record.result };
        if (record.failure) throw new ProductImageError(record.failure.status, record.failure.code, record.failure.message);
        if (record.leaseUntil && record.leaseUntil > now) throw pending();
        await tx.update(journal).set({ leaseId, leaseUntil }).where(eq(journal.id, input.id));
        return { operation: { ...record, leaseId, leaseUntil }, recover: true };
      }
      const [{ value }] = await tx.select({ value: count() }).from(journal)
        .where(and(eq(journal.actorId, actorId), gt(journal.createdAt, new Date(now.getTime() - 600_000))));
      if (value >= 20) throw new ProductImageError(429, 'RATE_LIMITED', 'Too many image changes. Try again later.');
      const previous = await currentProduct(tx, productId);
      if (!previous) throw new ProductImageError(404, 'PRODUCT_NOT_FOUND', 'An active product was not found.');
      if (previous.imageVersion.toString() !== input.version) throw conflict();
      const pendingForProduct = and(eq(journal.actorId, actorId), eq(journal.productId, productId), eq(journal.status, 'uploading'));
      const [active] = await tx.select({ id: journal.id }).from(journal).where(and(pendingForProduct,
        or(gt(journal.createdAt, new Date(now.getTime() - expiredAfter)), gt(journal.leaseUntil, now)))).limit(1);
      if (active) throw new ProductImageError(409, 'IMAGE_OPERATION_IN_PROGRESS',
        'An earlier upload for this product is still pending. Retry the original request or wait for it to expire.');
      const expired = abandoned();
      await tx.update(journal).set({ status: 'failed', cleanupAfter: now, leaseUntil: null, leaseId: null,
        failure: { status: expired.status, code: expired.code, message: expired.message } }).where(pendingForProduct);
      const imageId = input.image ? randomUUID() : null;
      const managedPath = imageId ? storage.path(productId, imageId) : null;
      const [operation] = await tx.insert(journal).values({ id: input.id, actorId, productId,
        payloadHash, status: 'uploading', imageId, managedPath, leaseId, leaseUntil, createdAt: now }).returning();
      if (!input.image) return { result: await finish(tx, state, operation, previous) };
      return { operation, recover: false };
    });
    const tryCleanup = () => cleanup(1, input.id).catch(() => undefined);
    if (reserved.result) { await tryCleanup(); return reserved.result; }
    const { operation, recover } = reserved;
    let file: FileReference | undefined;
    try {
      if (recover) file = await storage.lookup(productId, operation.imageId!, operation.managedPath!);
      else file = { productId, ...await storage.upload(productId, operation.imageId!, input.image!) };
    } catch (error) {
      if (error instanceof ProductImageError && ['IMAGE_STORAGE_AUTH_FAILED', 'IMAGE_STORAGE_LIMIT_REACHED', 'IMAGE_STORAGE_RATE_LIMITED', 'IMAGE_UPLOAD_REJECTED'].includes(error.code)) {
        await failOperation(operation, error);
        throw error;
      }
    }
    if (!file) {
      if (clock().getTime() - operation.createdAt.getTime() >= expiredAfter) {
        const error = abandoned();
        await failOperation(operation, error);
        throw error;
      }
      await locked(async (tx) => {
        await tx.update(journal).set({ leaseId: null, leaseUntil: null })
          .where(and(eq(journal.id, input.id), eq(journal.leaseId, operation.leaseId!)));
      });
      throw pending();
    }
    try {
      const result = await locked(async (tx, state) => {
        const [record] = await tx.select().from(journal).where(eq(journal.id, input.id));
        if (record.result) return record.result;
        if (record.status !== 'uploading' || record.leaseId !== operation.leaseId) throw pending();
        const previous = await currentProduct(tx, productId);
        if (!previous || previous.imageVersion.toString() !== input.version) throw conflict();
        return finish(tx, state, operation, previous, file);
      });
      await tryCleanup();
      return result;
    } catch (error) {
      if (error instanceof ProductImageError && error.code === 'IMAGE_MUTATION_PENDING') throw error;
      const failure = error instanceof ProductImageError ? error
        : new ProductImageError(500, 'IMAGE_ASSIGNMENT_FAILED', 'The image could not be assigned.');
      // If commit actually succeeded, the status guard leaves its recorded result and cleanup intact.
      const committed = await failOperation(operation, failure, file);
      await tryCleanup();
      if (committed) return committed;
      throw failure;
    }
  }

  return { mutate, cleanup };
}
