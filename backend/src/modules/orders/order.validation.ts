import { z } from 'zod';

const uuid = z.uuid().transform((value) => value.toLowerCase());
const quantity = z.number().int().min(1).max(2_147_483_647);
const note = z.string().trim().max(1000).refine((value) => !value.includes('\0'))
  .transform((value) => value || null).nullable();
const mrp = z.string().regex(/^\d{1,10}(?:\.\d{1,2})?$/).transform((value) => {
  const [whole, fraction = ''] = value.split('.');
  return `${BigInt(whole)}.${fraction.padEnd(2, '0')}`;
});
const item = z.strictObject({ productId: uuid, quantity, expectedMrp: mrp.optional() });
const items = z.array(item).min(1).max(200)
  .refine((lines) => new Set(lines.map(({ productId }) => productId)).size === lines.length, 'Product IDs must be unique.')
  .transform((lines) => lines.sort((a, b) => a.productId.localeCompare(b.productId)));
const requestId = uuid;
const expectedOrderRevision = z.number().int().min(1).max(2_147_483_647);
const editFields = { items: items.optional(), notes: note.optional() };
const edit = z.strictObject(editFields).refine((value) => value.items !== undefined || value.notes !== undefined);
const cancelFields = { cancellationReason: note.optional() };

export const orderCreate = z.strictObject({
  mutationRequestId: requestId, customerId: uuid, items, notes: note.optional(),
}).refine((value) => value.items.every((line) => line.expectedMrp !== undefined), 'Expected MRP is required for each product.');
export const orderEdit = z.strictObject({ mutationRequestId: requestId, expectedOrderRevision, ...editFields })
  .refine((value) => value.items !== undefined || value.notes !== undefined, 'Provide items or notes.');
export const orderCancel = z.strictObject({ mutationRequestId: requestId, expectedOrderRevision, ...cancelFields });
const externalBillNumber = z.string().trim().min(1).max(120)
  .refine((value) => !/[\u0000-\u001f\u007f]/u.test(value));
export const orderBillingStatus = z.discriminatedUnion('targetStatus', [
  z.strictObject({
    mutationRequestId: requestId, expectedOrderRevision, targetStatus: z.literal('BILLED'),
    externalBillNumber: externalBillNumber.optional(), billingNotes: note.optional(), reason: note.optional(),
  }),
  z.strictObject({
    mutationRequestId: requestId, expectedOrderRevision, targetStatus: z.literal('PENDING_BILLING'), reason: note.optional(),
  }),
]);
export const orderBillingAcknowledgement = z.strictObject({
  mutationRequestId: requestId, expectedOrderRevision,
  reason: z.string().trim().min(1).max(1000).refine((value) => !value.includes('\0')),
});
export const orderReconcile = z.strictObject({
  mutationRequestId: requestId, expectedOrderRevision,
  expectedStockImportGeneration: z.string().regex(/^(0|[1-9][0-9]{0,18})$/),
  reason: z.string().trim().min(1).max(1000).refine((value) => !value.includes('\0')),
  restorations: z.array(z.strictObject({ productId: uuid, quantity: z.number().int().min(0).max(2_147_483_647) })).min(1).max(200)
    .refine((lines) => new Set(lines.map(({ productId }) => productId)).size === lines.length)
    .transform((lines) => lines.sort((a, b) => a.productId.localeCompare(b.productId))),
  action: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('edit'), changes: edit }),
    z.strictObject({ kind: z.literal('cancel'), ...cancelFields }),
  ]),
});

export const orderId = uuid;
const moment = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const pagination = {
  page: z.string().regex(/^[1-9][0-9]{0,5}$/).transform(Number).default(1),
  limit: z.string().regex(/^[1-9][0-9]{0,2}$/).transform(Number).refine((value) => value <= 100).default(25),
};
export const statusHistoryQuery = z.strictObject(pagination);
export const orderQuery = z.strictObject({
  customerId: uuid.optional(), createdBy: uuid.optional(),
  status: z.enum(['PENDING_BILLING', 'BILLED', 'CANCELLED']).optional(),
  search: z.string().trim().min(1).max(120).refine((value) => !value.includes('\0')).optional(),
  from: moment.optional(), to: moment.optional(), sort: z.enum(['newest', 'oldest']).default('newest'),
  billedFrom: moment.optional(), billedTo: moment.optional(),
  billingReconciliationRequired: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  externalBillNumber: externalBillNumber.optional(),
  ...pagination,
}).refine(({ from, to }) => !from || !to || from <= to, 'From must precede to.')
  .refine(({ billedFrom, billedTo }) => !billedFrom || !billedTo || billedFrom <= billedTo, 'Billed from must precede billed to.');

export type OrderCreate = z.output<typeof orderCreate>;
export type OrderEdit = z.output<typeof orderEdit>;
export type OrderCancel = z.output<typeof orderCancel>;
export type OrderReconcile = z.output<typeof orderReconcile>;
export type OrderQuery = z.output<typeof orderQuery>;
export type OrderRequest =
  | { kind: 'create'; body: OrderCreate }
  | { kind: 'edit'; id: string; body: OrderEdit }
  | { kind: 'cancel'; id: string; body: OrderCancel }
  | { kind: 'billingStatus'; id: string; body: z.output<typeof orderBillingStatus> }
  | { kind: 'billingAcknowledgement'; id: string; body: z.output<typeof orderBillingAcknowledgement> }
  | { kind: 'reconcile'; id: string; body: OrderReconcile };
