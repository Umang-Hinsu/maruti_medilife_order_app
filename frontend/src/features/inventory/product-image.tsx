import { Package } from 'lucide-react';
import { useState } from 'react';
import { productImageUrl } from './presentation';

export function ProductImage({ path }: { path: string | null }) {
  const source = productImageUrl(path);
  const [failed, setFailed] = useState<string>();
  return (
    <span className="product-image">
      {source && failed !== source
        ? <img src={source} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(source)} />
        : <Package size={22} aria-hidden="true" data-image-fallback="" />}
    </span>
  );
}
