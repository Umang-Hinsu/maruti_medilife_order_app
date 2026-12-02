import { z } from 'zod';

export const revisionSchema = z.string().regex(/^(0|[1-9][0-9]*)$/);
export const versionSchema = z.object({ data: z.object({
  inventoryRevision: revisionSchema,
  customerRevision: revisionSchema,
  resetRevision: revisionSchema.optional(),
}) });
const date = z.iso.datetime({ offset: true });
const id = z.uuid();
const company = z.object({ id, name: z.string() });
const stockQuantity = z.number().int().nonnegative();
const imageFields = {
  imagePath: z.string().nullable(),
  imageUrl: z.string().nullable().optional(),
  imageVersion: revisionSchema.optional(),
  imageUpdatedAt: date.nullable().optional(),
};
const product = company.extend({
  companyId: id,
  packing: z.string(),
  stockQuantity,
  mrp: z.string().regex(/^\d+(?:\.\d+)?$/),
  ...imageFields,
});
const customer = company.extend({
  address: z.string().nullable(),
  active: z.boolean(), updatedAt: date,
});

const unique = (rows: { id: string }[]) => new Set(rows.map((row) => row.id)).size === rows.length;
export const inventorySnapshotSchema = z.object({ data: z.object({
  inventoryRevision: revisionSchema, snapshotAt: date,
  resetRevision: revisionSchema.optional(),
  companies: z.array(company).refine(unique),
  products: z.array(product).refine(unique),
}).refine(({ companies, products }) => {
  const companyIds = new Set(companies.map((row) => row.id));
  return products.every((row) => companyIds.has(row.companyId));
}) });

export const customerSnapshotSchema = z.object({ data: z.object({
  customerRevision: revisionSchema, snapshotAt: date,
  customers: z.array(customer).refine(unique).refine((rows) => rows.every((row) => row.active)),
}) });

const inventoryRevisions = z.object({ previousInventoryRevision: revisionSchema, inventoryRevision: revisionSchema });
export const orderDeltaSchema = inventoryRevisions.extend({
  affectedProducts: z.array(z.object({ productId: id, stockQuantity, active: z.boolean() })),
});
export const imageDeltaSchema = inventoryRevisions.extend({ id, ...imageFields });
export const importDeltaSchema = z.object({ baseRevision: revisionSchema, inventoryRevision: revisionSchema });
export const customerDeltaSchema = z.object({
  previousCustomerRevision: revisionSchema, customerRevision: revisionSchema,
  data: customer,
});

export const older = (a: string, b: string) => BigInt(a) < BigInt(b);
