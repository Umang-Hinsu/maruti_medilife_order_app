import { and, asc, count, eq, gt, not, sql } from 'drizzle-orm';
import type { PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { readInventoryState, type InventoryDatabase } from '../../db/inventory-state.js';
import { companies, inventoryState, products } from '../../db/schema/index.js';
import type { ActiveFilter, ProductFilter } from './catalog.validation.js';
import { matchesSnapshotETag } from '../sync/snapshot.js';

const activeProduct = and(eq(products.active, true), eq(companies.active, true))!;
const catalogProduct = {
  id: products.id, companyId: products.companyId, name: products.name, packing: products.packing,
  stockQuantity: products.stockQuantity, mrp: products.mrp, imagePath: products.imagePath,
  imageUrl: products.imageUrl, imageUpdatedAt: products.imageUpdatedAt, imageVersion: sql<string>`${products.imageVersion}::text`,
};
const productFields = {
  ...catalogProduct, companyName: companies.name, active: products.active, companyActive: companies.active,
  createdAt: products.createdAt, updatedAt: products.updatedAt,
};
const companyOrder = [asc(companies.normalizedName), asc(companies.id)];
const productOrder = [asc(products.normalizedName), asc(products.normalizedPacking), asc(products.id)];

function filterProducts(active: ActiveFilter) {
  if (active === 'all') return;
  return active === 'true' ? activeProduct : not(activeProduct);
}

export function createCatalogStore<T extends PgQueryResultHKT>(getDb: () => InventoryDatabase<T>) {
  return {
    companies(active: ActiveFilter, id?: string) {
      return getDb().select({
        id: companies.id, name: companies.name, active: companies.active, activeProductCount: count(products.id),
      }).from(companies).leftJoin(products, and(eq(products.companyId, companies.id), activeProduct))
        .where(and(active === 'all' ? undefined : eq(companies.active, active === 'true'),
          id ? eq(companies.id, id) : undefined))
        .groupBy(companies.id).orderBy(...companyOrder);
    },

    async products(filter: ProductFilter) {
      const { active, search, packing, companyId, stock, page, limit } = filter;
      const rows = await getDb().select(productFields).from(products)
        .innerJoin(companies, eq(products.companyId, companies.id))
        .where(and(
          filterProducts(active),
          search ? sql`strpos(lower(${products.name}), lower(${search}::text)) > 0` : undefined,
          packing ? sql`strpos(lower(${products.packing}), lower(${packing}::text)) > 0` : undefined,
          companyId ? eq(products.companyId, companyId) : undefined,
          stock === 'in-stock' ? gt(products.stockQuantity, 0) : stock === 'out-of-stock' ? eq(products.stockQuantity, 0) : undefined,
        )).orderBy(...productOrder).limit(limit + 1).offset((page - 1) * limit);
      return { data: rows.slice(0, limit), pagination: { page, limit, hasMore: rows.length > limit } };
    },

    async product(id: string, active: ActiveFilter) {
      const [product] = await getDb().select(productFields).from(products)
        .innerJoin(companies, eq(products.companyId, companies.id))
        .where(and(eq(products.id, id), filterProducts(active)));
      return product;
    },

    updateImage(id: string, imagePath: string | null) {
      return getDb().transaction(async (tx) => {
        const state = await readInventoryState(tx, true);
        const [product] = await tx.select({
          imagePath: products.imagePath, imageFileId: products.imageFileId, imageVersion: products.imageVersion,
          imageUpdatedAt: products.imageUpdatedAt,
        }).from(products).where(eq(products.id, id));
        if (!product) return;
        if (product.imageFileId) return { kind: 'managed' as const };
        const previousInventoryRevision = state.revision.toString();
        if (product.imagePath === imagePath) return { kind: 'updated' as const, data: {
          id, imagePath, imageUrl: null, imageVersion: product.imageVersion.toString(), imageUpdatedAt: product.imageUpdatedAt,
          previousInventoryRevision, inventoryRevision: previousInventoryRevision,
        } };
        const updatedAt = new Date();
        const revision = state.revision + 1n;
        const imageVersion = product.imageVersion + 1n;
        await tx.update(products).set({ imagePath, imageVersion, imageUpdatedAt: updatedAt, updatedAt }).where(eq(products.id, id));
        await tx.update(inventoryState).set({ revision, updatedAt }).where(eq(inventoryState.id, state.id));
        return { kind: 'updated' as const, data: {
          id, imagePath, imageUrl: null, imageVersion: imageVersion.toString(), imageUpdatedAt: updatedAt,
          previousInventoryRevision, inventoryRevision: revision.toString(),
        } };
      }, { isolationLevel: 'read committed' });
    },

    async version() {
      const state = await readInventoryState(getDb());
      return { inventoryRevision: state.revision.toString(), updatedAt: state.updatedAt };
    },

    snapshot(ifNoneMatch?: string) {
      return getDb().transaction(async (tx) => {
        const state = await readInventoryState(tx);
        const inventoryRevision = state.revision.toString();
        const etag = `W/"inventory-v3-${inventoryRevision}"`;
        if (matchesSnapshotETag(ifNoneMatch, etag)) return { etag };

        const activeCompanies = await tx.select({ id: companies.id, name: companies.name }).from(companies)
          .where(eq(companies.active, true)).orderBy(...companyOrder);
        const activeProducts = await tx.select(catalogProduct).from(products)
          .innerJoin(companies, eq(products.companyId, companies.id))
          .where(activeProduct).orderBy(...productOrder);
        return { etag, data: { inventoryRevision, resetRevision: state.resetRevision.toString(),
          snapshotAt: state.updatedAt, companies: activeCompanies, products: activeProducts } };
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    },
  };
}

export type CatalogStore = ReturnType<typeof createCatalogStore>;
