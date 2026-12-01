import { z } from 'zod';
import { isReservedImagePath } from '../product-images/image-reference.js';

const active = z.enum(['true', 'false', 'all']).default('true');
const search = z.string().trim().min(1).max(120).refine((value) => !value.includes('\0'));
const page = z.string().regex(/^[1-9][0-9]{0,5}$/).transform(Number).default(1);
const limit = z.string().regex(/^[1-9][0-9]{0,2}$/).transform(Number)
  .refine((value) => value <= 100).default(25);

export const companyQuery = z.strictObject({ active });
export const productQuery = z.strictObject({
  active, search: search.optional(), packing: search.optional(), companyId: z.uuid().optional(),
  stock: z.enum(['in-stock', 'out-of-stock', 'all']).default('all'), page, limit,
});
export const catalogId = z.uuid();
export const productImage = z.strictObject({
  imagePath: z.string().min(1).max(512)
    .refine((path) => /^\/?[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/.test(path)
      && path === path.trim()
      && !isReservedImagePath(path)
      && path.split('/').every((segment) => segment !== '.' && segment !== '..'))
    .nullable(),
});

export type ActiveFilter = z.output<typeof companyQuery>['active'];
export type ProductFilter = z.output<typeof productQuery>;
