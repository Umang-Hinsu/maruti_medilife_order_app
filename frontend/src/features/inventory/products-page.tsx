import { useDeferredValue, useSyncExternalStore } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/page-states';
import { Button } from '@/components/ui/button';
import { ProductStockStatus } from './product-stock-status';
import { useCacheSync } from '@/lib/sync/service';
import type { ProductSnapshotRow } from './contracts';
import { Link, useSearchParams } from 'react-router';
import { ProductImageViewer } from './product-image-viewer';
import { formatMrp } from './presentation';
import { ProductImage } from './product-image';
import { useInventory } from './use-inventory';
import './inventory.css';

const desktopMedia = window.matchMedia('(min-width: 64rem)');
function subscribeDesktop(listener: () => void) {
  desktopMedia.addEventListener('change', listener);
  return () => desktopMedia.removeEventListener('change', listener);
}

export function ProductsPage() {
  const [filters, setFilters] = useSearchParams();
  const search = filters.get('q') ?? '';
  const company = filters.get('company') ?? '';
  function updateFilters(nextSearch: string, nextCompany: string) {
    const params = new URLSearchParams();
    if (nextSearch) params.set('q', nextSearch);
    if (nextCompany) params.set('company', nextCompany);
    void setFilters(params, { replace: true });
  }
  const desktop = useSyncExternalStore(subscribeDesktop, () => desktopMedia.matches);
  const syncStatus = useCacheSync((state) => state.status);
  const inventory = useInventory(company, useDeferredValue(search));
  const data = inventory?.available ? inventory.data : undefined;
  const busy = syncStatus === 'initializing' || syncStatus === 'syncing';
  const selectedCompany = data && !data.companies.some(({ id }) => id === company) ? '' : company;

  const companyNames = new Map(data?.companies.map(({ id, name }) => [id, name]));
  const detailsLink = (product: ProductSnapshotRow) => (
    <Link className="product-link" to={`/products/${product.id}`} state={{ fromProductList: true }}
      aria-label={`View details for ${product.name}`}>
      <ChevronRight size={20} aria-hidden="true" />
    </Link>
  );

  return (
    <PageContainer>
      <ProductImageViewer>
        <div className="inventory-page">
          <PageHeader title="Products" />
          <div className="inventory-toolbar">
            <label className="inventory-search">
              <Search size={18} aria-hidden="true" />
              <span className="sr-only">Search products or companies</span>
              <input type="search" className="form-input" value={search} onChange={(event) => updateFilters(event.target.value, selectedCompany)}
                placeholder="Search product or company…" />
            </label>
            <label className="inventory-company">
              <span className="sr-only">Company</span>
              <select className="form-input" value={selectedCompany} onChange={(event) => updateFilters(search, event.target.value)}>
                <option value="">All companies</option>
                {data?.companies.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            {(search || selectedCompany) && <Button onClick={() => updateFilters('', '')}>Clear filters</Button>}
          </div>
          {(!inventory || (!data && busy)) && <LoadingState>Loading inventory…</LoadingState>}
          {inventory && !data && !busy && <ErrorState>Inventory is unavailable. Open <Link to="/sync">Data synchronization</Link> to retry.</ErrorState>}
          {inventory?.available && inventory.stale && <p className="inventory-warning" role="status">Cached stock and MRP may be outdated. <Link to="/sync">Data synchronization</Link></p>}
          {data && data.products.length === 0 && (
            <EmptyState>{search.trim() ? 'No matching products.' : selectedCompany ? 'No products for this company.' : 'No active products in inventory.'}</EmptyState>
          )}
          {data && data.products.length > 0 && (desktop ? (
            <table className="product-table" aria-label="Products">
              <thead><tr><th scope="col">Product</th><th scope="col">Company</th><th scope="col">Packing</th>
                <th scope="col">MRP</th><th scope="col">Stock</th><th scope="col">Status</th><th scope="col">Details</th></tr></thead>
              <tbody>{data.products.map((product) => (
                <tr key={product.id}>
                  <th scope="row"><span className="product-title"><ProductImage reference={product} name={product.name} />{product.name}</span></th>
                  <td>{companyNames.get(product.companyId)}</td><td>{product.packing}</td>
                  <td>{formatMrp(product.mrp)}</td><td>{product.stockQuantity}</td><td><ProductStockStatus quantity={product.stockQuantity} /></td><td>{detailsLink(product)}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : (
            <ul className="product-list" aria-label="Products">
              {data.products.map((product) => (
                <li key={product.id}>
                  <ProductImage reference={product} name={product.name} />
                  <div className="product-details">
                    <strong>{product.name}</strong>
                    <p>{companyNames.get(product.companyId)} · {product.packing}</p>
                    <p>Stock {product.stockQuantity} · {formatMrp(product.mrp)}</p>
                  </div>
                  <div className="product-actions"><ProductStockStatus quantity={product.stockQuantity} />{detailsLink(product)}</div>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </ProductImageViewer>
    </PageContainer>
  );
}
