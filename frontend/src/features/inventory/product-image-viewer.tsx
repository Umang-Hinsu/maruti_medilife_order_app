import { Minus, Plus, X } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { productVariantUrl, type ImageReference } from './presentation';

const OpenImage = createContext<((reference: ImageReference, name: string, trigger: HTMLElement) => void) | null>(null);
export const useOpenProductImage = () => useContext(OpenImage);

export function ProductImageViewer({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const opener = useRef<HTMLElement>(null);
  const image = location.hash === '#product-image' ? location.state?.productImage : undefined;
  const source = image?.reference ? productVariantUrl(image.reference, true) : undefined;
  useEffect(() => {
    const worker = navigator.serviceWorker;
    if (!source || !worker) return;
    const invalidate = (event: MessageEvent) => {
      if (event.data?.type === 'MARUTI_IMAGE_CACHE_CHANGED' && Array.isArray(event.data.obsoleteUrls)
        && event.data.obsoleteUrls.includes(source)) void navigate(-1);
    };
    worker.addEventListener('message', invalidate);
    return () => worker.removeEventListener('message', invalidate);
  }, [navigate, source]);
  return <OpenImage.Provider value={(reference, name, trigger) => {
    opener.current = trigger;
    void navigate({ pathname: location.pathname, search: location.search, hash: '#product-image' },
      { state: { ...location.state, productImage: { reference, name } }, preventScrollReset: true });
  }}>
    {children}
    {source && <Viewer key={source} source={source} thumbnail={image.reference.imageUrl ? productVariantUrl(image.reference) : undefined} name={image.name}
      opener={opener} close={() => void navigate(-1)} />}
  </OpenImage.Provider>;
}

type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const initialView = { x: 0, y: 0, scale: 1 };

function Viewer({ source, thumbnail, name, close, opener }: {
  source: string; thumbnail?: string; name: string; close: () => void; opener: RefObject<HTMLElement | null>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const pointerType = useRef('');
  const touchStart = useRef<Point | null>(null);
  const lastTap = useRef<{ point: Point; time: number } | null>(null);
  const [view, setView] = useState(initialView);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [publicFallback, setPublicFallback] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    const restoreFocus = opener.current;
    const style = document.documentElement.style;
    const overflow = style.overflow;
    element?.showModal();
    style.overflow = 'hidden';
    return () => {
      element?.close();
      style.overflow = overflow;
      if (restoreFocus?.isConnected) restoreFocus.focus({ preventScroll: true });
    };
  }, [opener]);

  function transform(factor: number, from?: Point, to = from) {
    const frame = stage.current?.getBoundingClientRect();
    const img = picture.current;
    if (!frame || !img) return;
    const width = img.offsetWidth;
    const height = img.offsetHeight;
    setView((current) => {
      const scale = Math.min(5, Math.max(1, current.scale * factor));
      if (scale === 1) return initialView;
      const ratio = scale / current.scale;
      const center = { x: frame.left + frame.width / 2, y: frame.top + frame.height / 2 };
      const start = from ?? center;
      const end = to ?? center;
      const boundX = Math.max(0, (width * scale - frame.width) / 2);
      const boundY = Math.max(0, (height * scale - frame.height) / 2);
      return {
        scale,
        x: Math.max(-boundX, Math.min(boundX, end.x - center.x + (current.x + center.x - start.x) * ratio)),
        y: Math.max(-boundY, Math.min(boundY, end.y - center.y + (current.y + center.y - start.y) * ratio)),
      };
    });
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pointers.current.size >= 2) return;
    pointerType.current = event.pointerType;
    const point = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, point);
    touchStart.current = event.pointerType === 'touch' && pointers.current.size === 1 ? point : null;
    if (pointers.current.size === 2) lastTap.current = null;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const next = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, next);
    if (touchStart.current && distance(touchStart.current, next) > 12) touchStart.current = null;
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      transform(distance(next, other) / Math.max(1, distance(previous, other)),
        midpoint(previous, other), midpoint(next, other));
    } else transform(1, previous, next);
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    const point = touchStart.current;
    touchStart.current = null;
    if (!point || event.type !== 'pointerup') return;
    const time = performance.now();
    if (lastTap.current && time - lastTap.current.time < 350 && distance(lastTap.current.point, point) < 32) {
      transform(view.scale > 1 ? 0 : 2.5, point);
      lastTap.current = null;
    } else lastTap.current = { point, time };
  }

  return <dialog ref={dialog} className="product-viewer" aria-label={`Product image for ${name}`}
    onCancel={(event) => { event.preventDefault(); close(); }}>
    <div className="product-viewer-layout">
      <div className="product-viewer-controls">
        <button type="button" aria-label="Zoom out" disabled={failed || view.scale <= 1} onClick={() => transform(1 / 1.5)}><Minus /></button>
        <button type="button" aria-label="Zoom in" disabled={failed || view.scale >= 5} onClick={() => transform(1.5)}><Plus /></button>
        <button type="button" aria-label="Close image" autoFocus onClick={close}><X /></button>
      </div>
      <div ref={stage} className="product-viewer-stage" onPointerDown={start} onPointerMove={move}
        onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onDoubleClick={(event) => {
          if (pointerType.current === 'mouse') {
            transform(view.scale > 1 ? 0 : 2.5, { x: event.clientX, y: event.clientY });
          }
        }}>
        {!loaded && thumbnail && <img className="product-viewer-preview" src={thumbnail}
          alt={failed ? name : ''} aria-hidden={!failed} decoding="async" crossOrigin={publicFallback ? undefined : 'anonymous'} referrerPolicy="no-referrer" />}
        {failed ? <p className="product-viewer-error" role="status">{thumbnail ? 'Full-size image unavailable. Showing the thumbnail when available.' : 'Image unavailable.'}</p> : <img key={String(publicFallback)} ref={picture} src={source} alt={name} draggable={false}
          crossOrigin={thumbnail && !publicFallback ? 'anonymous' : undefined}
          decoding="async" referrerPolicy="no-referrer" onLoad={() => setLoaded(true)} onError={() => {
            if (thumbnail && !publicFallback && navigator.onLine) setPublicFallback(true);
            else setFailed(true);
          }}
          className={loaded ? undefined : 'product-viewer-loading'}
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />}
      </div>
    </div>
  </dialog>;
}
