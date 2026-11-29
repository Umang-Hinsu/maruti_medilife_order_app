import { useDeferredValue, useState, useSyncExternalStore } from 'react';
import { ImagePlus, Search } from 'lucide-react';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/page-states';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/status-badge';
import { useConnectivity } from '@/hooks/use-connectivity';
import { refreshCaches, useCacheSync } from '@/lib/sync/service';
import type { ProductSnapshotRow } from './contracts';
import { ImageEditor } from './image-editor';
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
  const [search, setSearch] = useState('');
  const [company, setCompany] = useState('');
  const [editingId, setEditingId] = useState('');
  const desktop = useSyncExternalStore(subscribeDesktop, () => desktopMedia.matches);
  const syncStatus = useCacheSync((state) => state.status);
  const { browserOnline, onlineOperationsAvailable } = useConnectivity();
  const inventory = useInventory(company, useDeferredValue(search));
  const data = inventory?.available ? inventory.data : undefined;
  const busy = syncStatus === 'initializing' || syncStatus === 'syncing';
  const selectedCompany = data && !data.companies.some(({ id }) => id === company) ? '' : company;
  if (data && company && !selectedCompany) setCompany('');
  const editing = data?.products.find((product) => product.id === editingId);
  if (editingId && data && !editing) setEditingId('');
  const companyNames = new Map(data?.companies.map(({ id, name }) => [id, name]));
  const edit = (product: ProductSnapshotRow) => (
    <Button className="product-edit" aria-label={`Edit image for ${product.name}`} disabled={!onlineOperationsAvailable}
      onClick={() => setEditingId(product.id)}><ImagePlus size={18} aria-hidden="true" /></Button>
  );
  const availability = (product: ProductSnapshotRow) => (
    <span className={product.stockQuantity > 0 ? 'stock-available' : 'stock-empty'}>
      <StatusBadge>{product.stockQuantity > 0 ? 'In stock' : 'Out of stock'}</StatusBadge>
    </span>
  );

  return (
    <PageContainer>
      <div className="inventory-page">
        <PageHeader title="Products" />
        <div className="inventory-toolbar">
          <label className="inventory-search">
            <Search size={18} aria-hidden="true" />
            <span className="sr-only">Search products or companies</span>
            <input type="search" className="form-input" value={search} onChange={(event) => setSearch(event.target.value)}
              placeholder="Search product or company…" />
          </label>
          <label className="inventory-company">
            <span className="sr-only">Company</span>
            <select className="form-input" value={selectedCompany} onChange={(event) => setCompany(event.target.value)}>
              <option value="">All companies</option>
              {data?.companies.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          {(search || selectedCompany) && <Button onClick={() => { setSearch(''); setCompany(''); }}>Clear filters</Button>}
          <Button disabled={busy || !browserOnline} onClick={() => void refreshCaches()}>Refresh inventory</Button>
        </div>
        {(!inventory || (!data && busy)) && <LoadingState>Loading inventory…</LoadingState>}
        {inventory && !data && !busy && <ErrorState>Inventory is unavailable. Refresh when connected to try again.</ErrorState>}
        {inventory?.available && inventory.stale && <p className="inventory-warning" role="status">Cached stock and MRP may be outdated.</p>}
        {data && data.products.length === 0 && (
          <EmptyState>{search.trim() ? 'No matching products.' : selectedCompany ? 'No products for this company.' : 'No active products in inventory.'}</EmptyState>
        )}
        {data && data.products.length > 0 && (desktop ? (
          <table className="product-table" aria-label="Products">
            <thead><tr><th scope="col">Product</th><th scope="col">Company</th><th scope="col">Packing</th>
              <th scope="col">MRP</th><th scope="col">Stock</th><th scope="col">Status</th><th scope="col">Image</th></tr></thead>
            <tbody>{data.products.map((product) => (
              <tr key={product.id}>
                <th scope="row"><span className="product-title"><ProductImage key={product.imagePath} path={product.imagePath} />{product.name}</span></th>
                <td>{companyNames.get(product.companyId)}</td><td>{product.packing}</td>
                <td>{formatMrp(product.mrp)}</td><td>{product.stockQuantity}</td><td>{availability(product)}</td><td>{edit(product)}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : (
          <ul className="product-list" aria-label="Products">
            {data.products.map((product) => (
              <li key={product.id}>
                <ProductImage key={product.imagePath} path={product.imagePath} />
                <div className="product-details">
                  <strong>{product.name}</strong>
                  <p>{companyNames.get(product.companyId)} · {product.packing}</p>
                  <p>Stock {product.stockQuantity} · {formatMrp(product.mrp)}</p>
                </div>
                <div className="product-actions">{availability(product)}{edit(product)}</div>
              </li>
            ))}
          </ul>
        ))}
        {editing && <ImageEditor key={editing.id} product={editing} onClose={() => setEditingId('')} />}
      </div>
    </PageContainer>
  );
}
