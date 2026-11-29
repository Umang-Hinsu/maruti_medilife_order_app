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
