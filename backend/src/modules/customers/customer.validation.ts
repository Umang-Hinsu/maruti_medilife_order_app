import { z } from 'zod';

const name = z.string().trim().min(1, 'Party Name is required.').max(160)
  .refine((value) => !/[\u0000-\u001f\u007f]/u.test(value), 'Use plain text.')
  .transform((value) => value.replace(/\s+/gu, ' '));
const optionalText = (limit: number) => z.string().trim().max(limit)
  .refine((value) => !value.includes('\0'), 'Use plain text.')
  .transform((value) => value || null).nullable().optional();
export const customerCreate = z.strictObject({ name, address: optionalText(500) });
export const customerUpdate = customerCreate.partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one customer field.');
export const customerQuery = z.strictObject({
  active: z.enum(['true', 'false', 'all']).default('true'),
  search: z.string().trim().min(1).max(120).refine((value) => !value.includes('\0')).optional(),
  page: z.string().regex(/^[1-9][0-9]{0,5}$/).transform(Number).default(1),
  limit: z.string().regex(/^[1-9][0-9]{0,2}$/).transform(Number).refine((value) => value <= 100).default(25),
});
export const customerId = z.uuid();

export type CustomerCreate = z.output<typeof customerCreate>;
export type CustomerUpdate = z.output<typeof customerUpdate>;
export type CustomerQuery = z.output<typeof customerQuery>;
