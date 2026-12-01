import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { products } from './products.js';
import { users } from './users.js';

export interface ImageMutationResult {
  id: string;
  imagePath: string | null;
  imageUrl: string | null;
  imageVersion: string;
  imageUpdatedAt: string | null;
  previousInventoryRevision: string;
  inventoryRevision: string;
}

export const productImageMutations = pgTable('product_image_mutations', {
  id: uuid().primaryKey(),
  productId: uuid('product_id').notNull().references(() => products.id),
  actorId: uuid('actor_id').notNull().references(() => users.id),
  payloadHash: text('payload_hash').notNull(),
  status: text({ enum: ['uploading', 'done', 'failed'] }).notNull(),
  imageId: uuid('image_id'),
  managedPath: text('managed_path'),
  result: jsonb().$type<ImageMutationResult>(),
  failure: jsonb().$type<{ status: number; code: string; message: string }>(),
  cleanupFile: jsonb('cleanup_file').$type<{ productId: string; imageFileId: string; imageUrl: string }>(),
  cleanupAfter: timestamp('cleanup_after', { withTimezone: true }),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  leaseId: uuid('lease_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('product_image_mutations_actor_created_idx').on(table.actorId, table.createdAt),
  index('product_image_mutations_cleanup_idx').on(table.cleanupAfter),
]);
