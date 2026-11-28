import { z } from 'zod';

const name = z.string().trim().min(1, 'Business name is required.').max(160)
  .refine((value) => !/[\u0000-\u001f\u007f]/u.test(value), 'Use plain text.')
  .transform((value) => value.replace(/\s+/gu, ' '));
const optionalText = (limit: number) => z.string().trim().max(limit)
  .refine((value) => !value.includes('\0'), 'Use plain text.')
  .transform((value) => value || null).nullable().optional();
const mobile = z.string().trim().max(40)
  .transform((value) => {
    if (!value) return null;
    const compact = value.replace(/[ ()-]/g, '');
    return /^\d{10}$/.test(compact) ? `+91${compact}` : compact;
  })
  .refine((value) => value === null || (value.startsWith('+91')
    ? /^\+91[6-9]\d{9}$/.test(value) : /^\+[1-9]\d{7,14}$/.test(value)),
  'Provide a valid Indian mobile number or an international number starting with +.')
  .nullable().optional();

const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function hasGstinChecksum(value: string) {
  const sum = [...value.slice(0, -1)].reduce((total, char, index) => {
    const weighted = digits.indexOf(char) * (index % 2 + 1);
    return total + Math.floor(weighted / 36) + weighted % 36;
  }, 0);
  return value.at(-1) === digits[(36 - sum % 36) % 36];
}
const gstin = z.string().trim().toUpperCase()
  .refine((value) => !value || (/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value)
    && hasGstinChecksum(value)), 'Provide a valid 15-character GSTIN with its check character.')
  .transform((value) => value || null).nullable().optional();

export const customerCreate = z.strictObject({
  name, contactPerson: optionalText(120), mobile, address: optionalText(500), city: optionalText(120), gstin,
});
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
