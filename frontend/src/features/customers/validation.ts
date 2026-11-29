import { z } from 'zod';

// Mirrors the customer API's validation and normalization.
const name = z.string().trim().min(1, 'Business name is required.').max(160)
  // eslint-disable-next-line no-control-regex -- same control-character restriction as the API.
  .refine((value) => !/[\u0000-\u001f\u007f]/u.test(value), 'Use plain text.')
  .transform((value) => value.replace(/\s+/gu, ' '));
const text = (limit: number) => z.string().trim().max(limit)
  .refine((value) => !value.includes('\0'), 'Use plain text.')
  .transform((value) => value || null);
const mobile = z.string().trim().max(40).transform((value) => {
  if (!value) return null;
  const compact = value.replace(/[ ()-]/g, '');
  return /^\d{10}$/.test(compact) ? `+91${compact}` : compact;
}).refine((value) => value === null || (value.startsWith('+91')
  ? /^\+91[6-9]\d{9}$/.test(value) : /^\+[1-9]\d{7,14}$/.test(value)),
'Enter a valid Indian mobile number or an international number starting with +.');
const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const gstin = z.string().trim().toUpperCase().refine((value) => {
  if (!value) return true;
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value)) return false;
  const sum = [...value.slice(0, -1)].reduce((total, char, index) => {
    const weighted = digits.indexOf(char) * (index % 2 + 1);
    return total + Math.floor(weighted / 36) + weighted % 36;
  }, 0);
  return value.at(-1) === digits[(36 - sum % 36) % 36];
}, 'Enter a valid 15-character GSTIN with its check character.').transform((value) => value || null);

export const customerFormSchema = z.object({ name, contactPerson: text(120), mobile, address: text(500), city: text(120), gstin });
export type CustomerInput = z.output<typeof customerFormSchema>;
export type CustomerFields = z.input<typeof customerFormSchema>;
