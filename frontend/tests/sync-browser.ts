import { api } from '@/lib/api/client';
import { catalogCache as db } from '@/lib/db/cache';
import { listCachedCompanies, listCachedCustomers, listCachedProducts, getCachedProduct, getCachedCustomer } from '@/lib/sync/repository';
import { refreshCaches, useCacheSync } from '@/lib/sync/service';
import { applyCustomerResult, applyImportResult, applyOrderInventoryResult, applyProductImageResult } from '@/lib/sync/mutations';

export async function inspect() {
  const companies = await db.companies.toArray();
  const products = await db.products.toArray();
  const customers = await db.customers.toArray();
  const metadata = await db.sync_metadata.toArray();
  const serializedBytes = new TextEncoder().encode(JSON.stringify({ companies, products, customers, metadata })).length;
  const estimate = await navigator.storage.estimate() as StorageEstimate & { usageDetails?: { indexedDB?: number } };
  return {
    version: db.verno, companies, products, customers, metadata, serializedBytes,
    indexedDbBytes: estimate.usageDetails?.indexedDB, state: useCacheSync.getState().status,
  };
}

export async function search() {
  const companies = await listCachedCompanies('FIX');
  const companyId = companies.available ? companies.data[0]?.id : undefined;
  const products = await listCachedProducts({ companyId, prefix: ' ZeR' });
  const customers = await listCachedCustomers('FIXTURE');
  const productId = products.available ? products.data[0]?.id : undefined;
  const customerId = customers.available ? customers.data[0]?.id : undefined;
  return {
    companies, products, customers, wrongCompany: await listCachedProducts({ companyId: 'absent' }),
    product: productId ? await getCachedProduct(productId) : undefined,
    customer: customerId ? await getCachedCustomer(customerId) : undefined,
  };
}

export async function corruptInventory() { await db.products.clear(); }
export async function revalidateInventory() {
  await db.sync_metadata.update('inventory', (row) => { if (row.key !== 'owner') row.requiredRevision = '0'; });
}
export function quotaFailure() {
  const put = db.products.bulkPut;
  db.products.bulkPut = () => { throw new DOMException('Fixture quota exceeded', 'QuotaExceededError'); };
  return () => { db.products.bulkPut = put; };
}

export const reload = () => refreshCaches();
export const concurrentRefresh = () => Promise.all([refreshCaches(), refreshCaches(), refreshCaches()]);
export const orderDelta = (payload: unknown) => applyOrderInventoryResult(payload);
export const importDelta = (payload: unknown) => applyImportResult(payload);
export async function updateImage(id: string, imagePath = 'images/updated.png', apply = true) {
  const { data } = await api.patch<{ data: unknown }>(`/products/${id}/image`, { imagePath });
  if (apply) await applyProductImageResult(data.data);
}
export async function addCustomer() {
  const { data } = await api.post<{ data: { id: string } }>('/customers', { name: 'Delta Customer', address: 'Delta address' });
  await applyCustomerResult(data);
  return data.data.id;
}
export async function editCustomer(id: string) {
  const response = await api.patch(`/customers/${id}`, { name: 'Edited Customer', address: 'Edited address' });
  await applyCustomerResult(response.data);
}
export async function changeCustomer(id: string, operation: 'delete' | 'restore') {
  const response = operation === 'delete' ? await api.delete(`/customers/${id}`) : await api.patch(`/customers/${id}/restore`);
  await applyCustomerResult(response.data);
}
