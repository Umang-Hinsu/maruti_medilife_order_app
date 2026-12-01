import { z } from 'zod';
import { ProductImageError } from './image-error.js';

const uuid = z.uuid();
export const imageFolders = { production: '/maruti-medilife/products', test: '/maruti-medilife-test/products' } as const;
export type ImageScope = keyof typeof imageFolders;
export const fileIdSchema = z.string().regex(/^[a-f0-9]{24}$/i);

export function invalidManagedImage() {
  return new ProductImageError(400, 'INVALID_MANAGED_IMAGE', 'The managed image reference is invalid.');
}

export function managedImagePath(scope: ImageScope, productId: string, imageId: string) {
  if (!uuid.safeParse(productId).success || !uuid.safeParse(imageId).success) throw invalidManagedImage();
  return `${imageFolders[scope]}/${productId.toLowerCase()}/${imageId.toLowerCase()}.webp`;
}

export function isReservedImagePath(path: string) {
  const normalized = '/' + path.toLowerCase().replace(/^\//, '');
  return Object.values(imageFolders).some((folder) => normalized.endsWith(folder) || normalized.includes(folder + '/'));
}

export function readManagedImageUrl(urlEndpoint: string, scope: ImageScope, productId: string, source: string) {
  const prefix = urlEndpoint + imageFolders[scope] + '/' + productId.toLowerCase() + '/';
  const imageId = source.startsWith(prefix) ? source.slice(prefix.length, -5) : '';
  const path = managedImagePath(scope, productId, imageId);
  if (source !== urlEndpoint + path) throw invalidManagedImage();
  return path;
}
