import { normalizedName, type Dataset } from '@/lib/db/cache';
import { currentSyncScope, useCacheSync } from './service';
import { db, scoped, validMetadata } from './storage';

type CacheRead<T> = { available: false } | { available: true; stale: boolean; data: T };

async function read<T>(dataset: Dataset, operation: () => Promise<T>): Promise<CacheRead<T>> {
  const scope = currentSyncScope();
  if (!scope) return { available: false };
  try {
    return await scoped(scope, 'r', async () => {
      const metadata = await validMetadata(dataset, scope);
      if (!metadata) return { available: false };
      const data = await operation();
      return { available: true, stale: Boolean(metadata.requiredRevision) || !navigator.onLine || useCacheSync.getState().status !== 'current', data };
    });
  } catch {
    return { available: false };
  }
}

export const listCachedCompanies = (prefix = '') => read('inventory', () => {
  const search = normalizedName(prefix);
  return search ? db.companies.where('normalizedName').startsWith(search).toArray()
    : db.companies.orderBy('normalizedName').toArray();
});

export const listCachedProducts = ({ companyId, prefix = '' }: { companyId?: string; prefix?: string } = {}) =>
  read('inventory', () => {
    const name = normalizedName(prefix);
    if (companyId && name) return db.products.where('[companyId+normalizedName]')
      .between([companyId, name], [companyId, name + '\uffff'], true, true).toArray();
    if (companyId) return db.products.where('companyId').equals(companyId).sortBy('normalizedName');
    if (name) return db.products.where('normalizedName').startsWith(name).toArray();
    return db.products.orderBy('normalizedName').toArray();
  });

export const getCachedProduct = (id: string) => read('inventory', () => db.products.get(id));
export const getCachedProductImages = (ids: string[]) => read('inventory', async () =>
  (await db.products.bulkGet(ids)).flatMap((product) => product && (product.imagePath || product.imageUrl) ? [{ id: product.id, imagePath: product.imagePath, imageUrl: product.imageUrl, imageVersion: product.imageVersion }] : []));
export const getCachedProductDetails = (id: string) => read('inventory', async () => {
  const product = await db.products.get(id);
  const company = product && await db.companies.get(product.companyId);
  return product && company ? { product, company } : undefined;
});
export const listCachedCustomers = (prefix = '') => read('customers', () => {
  const name = normalizedName(prefix);
  return name ? db.customers.where('normalizedName').startsWith(name).toArray()
    : db.customers.orderBy('normalizedName').toArray();
});
export const getCachedCustomer = (id: string) => read('customers', () => db.customers.get(id));

export const browseCachedInventory = (requestedCompany: string, search: string) => read('inventory', async () => {
  const companies = await db.companies.orderBy('normalizedName').toArray();
  const companyId = companies.some(({ id }) => id === requestedCompany) ? requestedCompany : '';
  const term = normalizedName(search);
  const matchingCompanies = new Set(companies
    .filter(({ normalizedName }) => term && normalizedName.includes(term)).map(({ id }) => id));
  const collection = companyId ? db.products.where('companyId').equals(companyId) : db.products.orderBy('normalizedName');
  const matching = term ? collection.filter((product) => product.normalizedName.includes(term) || matchingCompanies.has(product.companyId)) : collection;
  const products = companyId ? await matching.sortBy('normalizedName') : await matching.toArray();
  return { companies, products };
});

export const searchCachedCustomers = (search = '') => read('customers', () => {
  const term = normalizedName(search);
  const collection = db.customers.orderBy('normalizedName');
  return term ? collection.filter((customer) => customer.normalizedName.includes(term)).toArray() : collection.toArray();
});
