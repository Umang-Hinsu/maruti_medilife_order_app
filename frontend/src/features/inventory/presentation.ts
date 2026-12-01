const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export function formatMrp(mrp: string) {
  const [whole, fraction = ''] = mrp.split('.');
  return rupees.formatToParts(BigInt(whole))
    .map((part) => part.type === 'fraction' ? fraction.padEnd(2, '0') : part.value).join('');
}

export function validImagePath(path: string) {
  return path.length <= 512 && path === path.trim()
    && /^\/?[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(path)
    && path.split('/').every((segment) => segment !== '.' && segment !== '..');
}

function resolveImageBase(input: string | undefined) {
  if (!input || !/^(?:https?:\/\/|\/(?!\/))/i.test(input)) return;
  try {
    const base = new URL(input, window.location.origin);
    if (base.username || base.password || base.search || base.hash) return;
    if (base.protocol !== 'https:' && base.origin !== window.location.origin
        && !(import.meta.env.DEV && base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))) return;
    if (!base.pathname.endsWith('/')) base.pathname += '/';
    return base;
  } catch {
    return undefined;
  }
}

const imageBase = resolveImageBase(import.meta.env.VITE_PRODUCT_IMAGE_BASE_URL);

export function productImageUrl(path: string | null) {
  return imageBase && path && validImagePath(path) ? new URL(path.replace(/^\//, ''), imageBase).href : undefined;
}

export type ImageReference = { imagePath: string | null; imageUrl?: string | null; imageVersion?: string };
const managedBase = resolveImageBase(import.meta.env.VITE_IMAGEKIT_URL_ENDPOINT);
export const configuredImageEndpoint = managedBase?.protocol === 'https:' ? managedBase.href : undefined;
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const managedPath = new RegExp(`^maruti-medilife(?:-test)?/products/${uuid}/${uuid}\\.webp$`);

export function productVariantUrl(reference: ImageReference, fullSize = false) {
  if (!reference.imageUrl) return productImageUrl(reference.imagePath);
  if (!/^[1-9][0-9]{0,18}$/.test(reference.imageVersion ?? '')) return;
  let url: URL;
  try { url = new URL(reference.imageUrl); } catch { return; }
  if (url.href !== reference.imageUrl || url.protocol !== 'https:' || url.username || url.password
    || url.port || url.search || url.hash) return;
  const path = managedBase
    ? url.href.startsWith(managedBase.href) ? url.href.slice(managedBase.href.length) : ''
    : url.hostname === 'ik.imagekit.io' && /^\/[A-Za-z0-9_-]+\//.test(url.pathname)
      ? url.pathname.split('/').slice(2).join('/') : '';
  if (!managedPath.test(path)) return;
  const size = fullSize ? 1200 : 120;
  return `${url.href}?tr=w-${size},h-${size},c-at_max,f-webp&v=${reference.imageVersion}`;
}
