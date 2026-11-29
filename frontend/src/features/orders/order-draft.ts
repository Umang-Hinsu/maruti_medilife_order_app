import { z } from 'zod';

export const MAX_QUANTITY = 2_147_483_647;
export const MAX_LINES = 200;
export const orderDraftSchema = z.object({
  customerId: z.uuid(),
  notes: z.string().trim().max(1000).refine((value) => !value.includes('\0')),
});

export function readQuantity(value: string) {
  const quantity = Number(value);
  return /^\d+$/.test(value) && Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_QUANTITY ? quantity : undefined;
}

export function paise(mrp: string) {
  const [whole, fraction = ''] = mrp.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

export function moneyText(amount: bigint) {
  return `${amount / 100n}.${String(amount % 100n).padStart(2, '0')}`;
}
