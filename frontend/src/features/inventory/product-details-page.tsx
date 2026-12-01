import { ArrowLeft } from 'lucide-react';
import { useCallback } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/page-states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { getCachedProductDetails } from '@/lib/sync/repository';
import { useCacheSync } from '@/lib/sync/service';
import { formatMrp } from './presentation';
import { ProductImage } from './product-image';
import { ProductImageManagement } from './product-image-management';
import { ProductImageViewer } from './product-image-viewer';
import { ProductStockStatus } from './product-stock-status';
import { useInventoryRead } from './use-inventory';
import './inventory.css';

export function ProductDetailsPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const status = useCacheSync((state) => state.status);
  const read = useCallback(() => getCachedProductDetails(id), [id]);
  const result = useInventoryRead(read, true, id);
  const details = result?.available ? result.data : undefined;
  const waiting = !result || (!result.available && (status === 'initializing' || status === 'syncing'));

  return <PageContainer>
    <ProductImageViewer>
      <div className="inventory-page product-detail-page">
        <Link className="control product-back" to="/products" onClick={(event) => {
          if (!location.state?.fromProductList || event.button !== 0
            || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          void navigate(-1);
        }}><ArrowLeft size={18} aria-hidden="true" /> Back to products</Link>
        <PageHeader title={details?.product.name ?? 'Product details'} />
        {waiting && <LoadingState>Loading product…</LoadingState>}
        {!waiting && !result.available && <ErrorState>Inventory is unavailable. Open <Link to="/sync">Data synchronization</Link> to retry.</ErrorState>}
        {result?.available && !details && <EmptyState>This product is missing or inactive.</EmptyState>}
        {details && <>
          {result?.available && result.stale && <p className="inventory-warning" role="status">Cached stock and MRP may be outdated. <Link to="/sync">Data synchronization</Link></p>}
          <div className="product-detail-layout">
            <section className="import-panel product-summary" aria-label="Product information">
              <ProductImage reference={details.product} name={details.product.name} eager />
              <dl>
                <div><dt>Company</dt><dd>{details.company.name}</dd></div>
                <div><dt>Packing</dt><dd>{details.product.packing}</dd></div>
                <div><dt>MRP</dt><dd>{formatMrp(details.product.mrp)}</dd></div>
                <div><dt>Available stock</dt><dd>{details.product.stockQuantity}</dd></div>
                <div><dt>Stock status</dt><dd><ProductStockStatus quantity={details.product.stockQuantity} /></dd></div>
              </dl>
            </section>
            <ProductImageManagement key={id} product={details.product} />
          </div>
        </>}
      </div>
    </ProductImageViewer>
  </PageContainer>;
}
