import { randomUUID } from 'node:crypto';
import { companies, orderItems, products } from '../../db/schema/index.js';
import type { OrderEdit, OrderReconcile } from './order.validation.js';

export const liveProductFields = {
  id: products.id, name: products.name, packing: products.packing, mrp: products.mrp,
  available: products.stockQuantity, active: products.active, companyActive: companies.active, companyName: companies.name,
};
export type LiveProduct = {
  id: string; name: string; packing: string; mrp: string;
  available: number; active: boolean; companyActive: boolean; companyName: string;
};
export type StoredItem = typeof orderItems.$inferSelect;
type RequestedItems = NonNullable<OrderEdit['items']>;
export type OrderActionError = { status: number; code: string; message: string; details?: object };

export class OrderError extends Error {
  constructor(readonly failure: OrderActionError) {
    super(failure.message);
  }
}

export function fail(status: number, code: string, message: string, details?: object): never {
  throw new OrderError({ status, code, message, details });
}

function cents(mrp: string) {
  return BigInt(mrp.replace('.', ''));
}

export function totals(items: { quantity: number; mrpSnapshot: string }[]) {
  let totalQuantity = 0n;
  let amountInCents = 0n;
  for (const item of items) {
    totalQuantity += BigInt(item.quantity);
    amountInCents += cents(item.mrpSnapshot) * BigInt(item.quantity);
  }
  const totalAmount = `${amountInCents / 100n}.${(amountInCents % 100n).toString().padStart(2, '0')}`;
  return { totalQuantity, totalAmount };
}

export function planOrderItems(
  oldItems: StoredItem[], requested: RequestedItems, liveProducts: LiveProduct[],
  generation: bigint, orderRevision: number, reconciliation?: OrderReconcile,
) {
  const previous = new Map(oldItems.map((item) => [item.productId, item]));
  const next = new Map(requested.map((item) => [item.productId, item]));
  const live = new Map(liveProducts.map((item) => [item.id, item]));
  const resolutions = new Map(reconciliation?.restorations.map(({ productId, quantity }) => [productId, quantity]));
  const ids = new Set([...previous.keys(), ...next.keys()]);
  const planned = [];
  const ambiguous = [];

  for (const productId of ids) {
    const old = previous.get(productId);
    const expected = next.get(productId);
    const product = live.get(productId);
    if (!product) fail(404, 'PRODUCT_NOT_FOUND', 'Product was not found.', { productId });
    const quantity = expected?.quantity ?? 0;
    const difference = quantity - (old?.quantity ?? 0);
    let held = old?.deductionGeneration === generation ? old.deductedQuantity : 0;
    if (difference > 0) {
      if (!product.active || !product.companyActive) {
        fail(409, 'PRODUCT_INACTIVE', 'Product or company is inactive.', { productId });
      }
      if (product.available < difference) {
        fail(409, 'INSUFFICIENT_STOCK', 'Available stock is lower than the requested deduction.',
          { productId, availableQuantity: product.available, requestedDeduction: difference });
      }
    }
    if (!old && expected?.expectedMrp !== product.mrp) {
      if (!expected?.expectedMrp) fail(400, 'EXPECTED_MRP_REQUIRED', 'Provide expected MRP for newly added products.', { productId });
      fail(409, 'PRICE_CHANGED', 'Product MRP changed.', { productId, expectedMrp: expected.expectedMrp, currentMrp: product.mrp });
    }

    const reduction = Math.max(0, -difference);
    const definitelyHeld = Math.min(reduction, held);
    const uncertain = reduction - definitelyHeld;
    if (uncertain) ambiguous.push({ productId, quantity: uncertain, automaticRestoreQuantity: definitelyHeld });
    const explicit = resolutions.get(productId) ?? 0;
    const delta = difference > 0 ? -difference : definitelyHeld + explicit;
    if (product.available + delta > 2_147_483_647) {
      fail(409, 'STOCK_LIMIT_EXCEEDED', 'Restoration exceeds the stock quantity limit.', { productId });
    }
    held += Math.max(0, difference) - definitelyHeld;
    planned.push({
      id: old?.id ?? randomUUID(), productId, old, quantity, deductedQuantity: held, delta,
      stockQuantity: product.available + delta, active: product.active && product.companyActive,
      productNameSnapshot: old?.productNameSnapshot ?? product.name,
      companyNameSnapshot: old?.companyNameSnapshot ?? product.companyName,
      packingSnapshot: old?.packingSnapshot ?? product.packing,
      mrpSnapshot: old?.mrpSnapshot ?? product.mrp,
    });
  }

  if (ambiguous.length && !reconciliation) {
    fail(409, 'STOCK_RECONCILIATION_REQUIRED', 'Confirm how much historical stock should be restored.',
      { stockImportGeneration: generation.toString(), orderRevision, products: ambiguous });
  }
  if (reconciliation && (ambiguous.length !== resolutions.size || ambiguous.some(({ productId, quantity }) =>
    !resolutions.has(productId) || resolutions.get(productId)! > quantity))) {
    fail(409, 'RECONCILIATION_MISMATCH', 'Provide a restoration decision for every ambiguous product within its quantity limit.',
      { stockImportGeneration: generation.toString(), orderRevision, products: ambiguous });
  }
  return planned;
}

