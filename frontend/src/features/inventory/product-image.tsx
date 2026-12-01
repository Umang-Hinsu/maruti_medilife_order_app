import { Image } from 'lucide-react';
import { useState } from 'react';
import { productVariantUrl, type ImageReference } from './presentation';
import { useOpenProductImage } from './product-image-viewer';

export function ProductImage({ reference, name, eager = false }: { reference?: ImageReference; name?: string; eager?: boolean }) {
  const source = reference && productVariantUrl(reference);
  return <ProductImageContent key={source} source={source} reference={reference} name={name} eager={eager} />;
}

function ProductImageContent({ source, reference, name, eager }: {
  source?: string; reference?: ImageReference; name?: string; eager: boolean;
}) {
  const [status, setStatus] = useState<'loaded' | 'failed'>();
  const [publicFallback, setPublicFallback] = useState(false);
  const open = useOpenProductImage();
  const visible = source && status !== 'failed';
  return (
    <span className="product-image">
      {status !== 'loaded' && <Image size={22} aria-hidden="true" data-image-fallback={visible ? undefined : ''} />}
      {visible && <img key={String(publicFallback)} src={source} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer"
        crossOrigin={reference?.imageUrl && !publicFallback ? 'anonymous' : undefined}
        onLoad={() => setStatus('loaded')} onError={() => {
          if (reference?.imageUrl && !publicFallback && navigator.onLine) setPublicFallback(true);
          else setStatus('failed');
        }} />}
      {reference && name && status === 'loaded' && open && <button type="button" className="product-image-trigger"
        aria-label={`View image for ${name}`} onClick={(event) => open(reference, name, event.currentTarget)} />}
    </span>
  );
}
