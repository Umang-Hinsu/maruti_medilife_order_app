import Dexie, { type EntityTable } from 'dexie';
import type { CustomerSummary } from '@/features/customers/contracts';
import type { CompanySnapshotRow, ProductSnapshotRow } from '@/features/inventory/contracts';

export type Dataset = 'inventory' | 'customers';
export type CacheScope = { userId: string; epoch: string };
export type DatasetMetadata = CacheScope & {
  key: Dataset;
  revision: string;
  snapshotAt: string;
  syncedAt: string;
  downloadedAt?: string;
  etag?: string;
  rowCount: number;
  companyCount?: number;
  requiredRevision?: string;
  resetRevision?: string;
};
type OwnerMetadata = CacheScope & { key: 'owner' };
export type CachedCompany = CompanySnapshotRow & { normalizedName: string };
export type CachedProduct = ProductSnapshotRow & { normalizedName: string };
export type CachedCustomer = CustomerSummary & { normalizedName: string };

class CatalogCache extends Dexie {
  companies!: EntityTable<CachedCompany, 'id'>;
  products!: EntityTable<CachedProduct, 'id'>;
  customers!: EntityTable<CachedCustomer, 'id'>;
  sync_metadata!: EntityTable<DatasetMetadata | OwnerMetadata, 'key'>;

  constructor() {
    super('maruti-medilife');
    this.version(1).stores({
      companies: 'id',
      products: 'id, companyId, normalizedName',
      customers: 'id, normalizedName',
      sync_metadata: 'key',
    });
    this.version(2).stores({
      companies: 'id, normalizedName',
      products: 'id, companyId, normalizedName, [companyId+normalizedName]',
      customers: 'id, normalizedName',
      sync_metadata: 'key',
    }).upgrade(async (tx) => {
      // Legacy rows lack an ownership epoch and completeness counts.
      await Promise.all(['companies', 'products', 'customers', 'sync_metadata'].map((name) => tx.table(name).clear()));
    });
    this.version(3).stores({}).upgrade(async (tx) => {
      // Older snapshots omit addresses. Force a fresh customer snapshot at the same revision.
      await tx.table('customers').clear();
      await tx.table('sync_metadata').delete('customers');
    });
    this.version(4).stores({}).upgrade(async (tx) => {
      const metadata = await tx.table('sync_metadata').get('inventory');
      if (metadata) await tx.table('sync_metadata').update('inventory', {
        requiredRevision: metadata.requiredRevision ?? metadata.revision, etag: undefined,
      });
    });
    this.version(5).stores({ customers: 'id, normalizedName' }).upgrade(async (tx) => {
      // Discard only the customer snapshot and its validator so old records cannot retain removed fields.
      await tx.table('customers').clear();
      await tx.table('sync_metadata').delete('customers');
    });
  }
}

export const catalogCache = new CatalogCache();
export const cacheTables = [catalogCache.companies, catalogCache.products, catalogCache.customers, catalogCache.sync_metadata];
export const ownsCache = (owner: CacheScope | undefined, scope: CacheScope) =>
  owner?.userId === scope.userId && owner.epoch === scope.epoch;

async function clearTables() {
  await Promise.all(cacheTables.map((table) => table.clear()));
}

export async function claimCatalogCache(userId: string, signal: AbortSignal): Promise<CacheScope> {
  return catalogCache.transaction('rw', cacheTables, async () => {
    signal.throwIfAborted();
    const owner = await catalogCache.sync_metadata.get('owner');
    signal.throwIfAborted();
    if (owner?.userId === userId && owner.epoch) return { userId, epoch: owner.epoch };
    await clearTables();
    const scope = { userId, epoch: crypto.randomUUID() };
    await catalogCache.sync_metadata.put({ key: 'owner', ...scope });
    signal.throwIfAborted();
    return scope;
  });
}

export async function clearCatalogCache(expected?: CacheScope) {
  await catalogCache.transaction('rw', cacheTables, async () => {
    if (expected && !ownsCache(await catalogCache.sync_metadata.get('owner'), expected)) return;
    await clearTables();
  });
}

export async function readMetadata(dataset: Dataset, scope: CacheScope) {
  const row = await catalogCache.sync_metadata.get(dataset);
  if (!row || row.key === 'owner' || !ownsCache(row, scope)) return undefined;
  const table = dataset === 'inventory' ? catalogCache.products : catalogCache.customers;
  if (!Number.isSafeInteger(row.rowCount) || await table.count() !== row.rowCount) return undefined;
  if (dataset === 'inventory' && await catalogCache.companies.count() !== row.companyCount) return undefined;
  return row;
}

export const normalizedName = (name: string) => name.trim().toLowerCase();
export const indexName = <T extends { name: string }>(row: T) => ({ ...row, normalizedName: normalizedName(row.name) });
