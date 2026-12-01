import { StatusBadge } from '@/components/ui/status-badge';

export function ProductStockStatus({ quantity }: { quantity: number }) {
  return <span className={quantity > 0 ? 'stock-available' : 'stock-empty'}>
    <StatusBadge>{quantity > 0 ? 'In stock' : 'Out of stock'}</StatusBadge>
  </span>;
}
