import { z } from 'zod';

// Mirrors the customer API's validation and normalization.
const name = z.string().trim().min(1, 'Party Name is required.').max(160)
  // eslint-disable-next-line no-control-regex -- same control-character restriction as the API.
  .refine((value) => !/[\u0000-\u001f\u007f]/u.test(value), 'Use plain text.')
  .transform((value) => value.replace(/\s+/gu, ' '));
const address = z.string().trim().max(500)
  .refine((value) => !value.includes('\0'), 'Use plain text.')
  .transform((value) => value || null);
export const customerFormSchema = z.object({ name, address });
export type CustomerInput = z.output<typeof customerFormSchema>;
export type CustomerFields = z.input<typeof customerFormSchema>;
