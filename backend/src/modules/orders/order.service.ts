import { createHash } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import type { PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { readInventoryState, type InventoryDatabase } from '../../db/inventory-state.js';
import { companies, customers, inventoryState, orderItems, orderMutations, orders, orderStatusHistory, products, stockMovements, users } from '../../db/schema/index.js';
import { fail, liveProductFields, planOrderItems, totals } from './order-stock.js';
import type { OrderQuery, OrderRequest } from './order.validation.js';

function orderView(row: typeof orders.$inferSelect) {
  const { idempotencyKey: _key, stockImportGeneration, totalQuantity, ...order } = row;
  return { ...order, totalQuantity: totalQuantity.toString(), stockImportGeneration: stockImportGeneration?.toString() ?? null };
}

function itemView(row: typeof orderItems.$inferSelect) {
  const { active: _active, deductedQuantity: _held, deductionGeneration: _generation, ...item } = row;
  return item;
}

function billingReference(order: typeof orders.$inferSelect) {
  return {
    billedAt: order.billedAt?.toISOString() ?? null, billedBy: order.billedBy,
    externalBillNumber: order.externalBillNumber, billingNotes: order.billingNotes,
  };
}

function readItems<T extends PgQueryResultHKT>(db: Pick<InventoryDatabase<T>, 'select'>, orderId: string) {
  return db.select().from(orderItems).where(and(eq(orderItems.orderId, orderId), eq(orderItems.active, true)))
    .orderBy(asc(orderItems.productNameSnapshot), asc(orderItems.id));
}

export function createOrderStore<T extends PgQueryResultHKT>(getDb: () => InventoryDatabase<T>) {
  return {
    async list(filter: OrderQuery) {
      const { search, customerId, createdBy, status, from, to, sort, page, limit,
        billedFrom, billedTo, billingReconciliationRequired, externalBillNumber } = filter;
      const direction = sort === 'oldest' ? asc : desc;
      const rows = await getDb().select().from(orders).where(and(
        customerId ? eq(orders.customerId, customerId) : undefined,
        createdBy ? eq(orders.createdBy, createdBy) : undefined,
        status ? eq(orders.status, status) : undefined,
        from ? gte(orders.createdAt, from) : undefined,
        to ? lte(orders.createdAt, to) : undefined,
        billedFrom ? gte(orders.billedAt, billedFrom) : undefined,
        billedTo ? lte(orders.billedAt, billedTo) : undefined,
        billingReconciliationRequired === undefined ? undefined : eq(orders.billingReconciliationRequired, billingReconciliationRequired),
        externalBillNumber ? sql`lower(${orders.externalBillNumber}) = lower(${externalBillNumber}::text)` : undefined,
        search ? or(sql`strpos(lower(${orders.orderNumber}), lower(${search}::text)) > 0`,
          sql`strpos(lower(${orders.customerSnapshot} ->> 'name'), lower(${search}::text)) > 0`,
          sql`strpos(lower(${orders.externalBillNumber}), lower(${search}::text)) > 0`) : undefined,
      )).orderBy(direction(orders.createdAt), direction(orders.id)).limit(limit + 1).offset((page - 1) * limit);
      return { data: rows.slice(0, limit).map(orderView), pagination: { page, limit, hasMore: rows.length > limit } };
    },

    get(id: string) {
      return getDb().transaction(async (tx) => {
        const [order] = await tx.select().from(orders).where(eq(orders.id, id));
        return order ? { ...orderView(order), items: (await readItems(tx, id)).map(itemView) } : undefined;
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    },

    async statusHistory(id: string, page: number, limit: number) {
      const db = getDb();
      const rows = await db.select({
        id: orderStatusHistory.id, previousStatus: orderStatusHistory.previousStatus,
        newStatus: orderStatusHistory.newStatus, changedBy: { id: users.id, username: users.username },
        changedAt: orderStatusHistory.changedAt, reason: orderStatusHistory.reason,
        billingReference: orderStatusHistory.billingReference, orderRevision: orderStatusHistory.orderRevision,
      }).from(orderStatusHistory).innerJoin(users, eq(users.id, orderStatusHistory.changedBy))
        .where(eq(orderStatusHistory.orderId, id)).orderBy(desc(orderStatusHistory.orderRevision))
        .limit(limit + 1).offset((page - 1) * limit);
      if (!rows.length) {
        const [order] = await db.select({ id: orders.id }).from(orders).where(eq(orders.id, id));
        if (!order) return;
      }
      return { data: rows.slice(0, limit), pagination: { page, limit, hasMore: rows.length > limit } };
    },

    mutate(actorId: string, request: OrderRequest) {
      const requestId = request.body.mutationRequestId;
      const payloadHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
      return getDb().transaction(async (tx) => {
        const state = await readInventoryState(tx, true);
        const [replay] = await tx.select().from(orderMutations).where(eq(orderMutations.requestId, requestId));
        if (replay) {
          if (replay.actorId !== actorId || replay.payloadHash !== payloadHash) {
            fail(409, 'IDEMPOTENCY_CONFLICT', 'The mutation request ID was already used with a different request.');
          }
          return replay.result;
        }

        const generation = state.stockImportGeneration;
        const now = new Date();
        const recordStatus = (previous: typeof orders.$inferSelect, saved: typeof orders.$inferSelect,
          reason: string | null | undefined) => tx.insert(orderStatusHistory).values({
          orderId: saved.id, previousStatus: previous.status, newStatus: saved.status,
          changedBy: actorId, changedAt: now, reason,
          billingReference: billingReference(saved), orderRevision: saved.revision,
        });
        async function recordMutation(saved: typeof orders.$inferSelect, result: object, audit: object) {
          await tx.insert(orderMutations).values({
            requestId, orderId: saved.id, actorId, revision: saved.revision, kind: request.kind, payloadHash, result, audit,
          });
          return result;
        }
        const creating = request.kind === 'create';
        const reconciliation = request.kind === 'reconcile' ? request.body : undefined;
        const action = request.kind === 'reconcile' ? request.body.action.kind : request.kind;
        const cancelling = action === 'cancel';
        let order: typeof orders.$inferSelect | undefined;
        let customerSnapshot: typeof orders.$inferSelect['customerSnapshot'];
        if (creating) {
          const [customer] = await tx.select({ name: customers.name, address: customers.address, active: customers.active })
            .from(customers).where(eq(customers.id, request.body.customerId)).for('share');
          if (!customer) fail(404, 'CUSTOMER_NOT_FOUND', 'Customer was not found.');
          if (!customer.active) fail(409, 'CUSTOMER_INACTIVE', 'Customer is inactive.');
          const { name, address } = customer;
          customerSnapshot = { name, address };
        } else {
          [order] = await tx.select().from(orders).where(eq(orders.id, request.id)).for('update');
          if (!order) fail(404, 'ORDER_NOT_FOUND', 'Order was not found.');
          const acknowledging = request.kind === 'billingAcknowledgement';
          if (order.status === 'CANCELLED' && !acknowledging) fail(409, 'ORDER_CANCELLED', 'Order is already cancelled.');
          if (order.status !== 'PENDING_BILLING' && order.status !== 'BILLED' && order.status !== 'CANCELLED') {
            fail(409, 'ORDER_STATUS_UNSUPPORTED', 'The existing order status cannot be changed.');
          }
          if (order.revision !== request.body.expectedOrderRevision) {
            fail(409, 'ORDER_VERSION_CONFLICT', 'Order revision changed.', { orderRevision: order.revision });
          }
        }
        if (request.kind === 'billingStatus' || request.kind === 'billingAcknowledgement') {
          const previous = order!;
          const patch: Partial<typeof orders.$inferInsert> = { revision: previous.revision + 1, updatedAt: now };
          if (request.kind === 'billingStatus') {
            if (previous.status === request.body.targetStatus) {
              fail(409, 'INVALID_STATUS_TRANSITION', 'The order already has the requested status.');
            }
            patch.status = request.body.targetStatus;
            if (request.body.targetStatus === 'BILLED') {
              patch.billedAt = now;
              patch.billedBy = actorId;
              patch.externalBillNumber = request.body.externalBillNumber ?? null;
              patch.billingNotes = request.body.billingNotes ?? null;
            }
          } else {
            if (!previous.billingReconciliationRequired) {
              fail(409, 'BILLING_RECONCILIATION_NOT_REQUIRED', 'The order has no pending external billing reconciliation.');
            }
            patch.billingReconciliationRequired = false;
          }
          const [saved] = await tx.update(orders).set(patch).where(eq(orders.id, previous.id)).returning();
          if (request.kind === 'billingStatus') await recordStatus(previous, saved, request.body.reason);
          return recordMutation(saved, {
            order: { ...orderView(saved), items: (await readItems(tx, saved.id)).map(itemView) },
            inventoryRevision: state.revision.toString(), previousInventoryRevision: state.revision.toString(),
            affectedProducts: [],
          }, {
            reason: request.body.reason ?? null,
            previousStatus: previous.status, previousBillingReference: billingReference(previous),
            billingReconciliationAcknowledged: request.kind === 'billingAcknowledgement',
          });
        }
        if (reconciliation && reconciliation.expectedStockImportGeneration !== generation.toString()) {
          fail(409, 'STOCK_RECONCILIATION_REQUIRED', 'An import changed the stock generation. Review reconciliation again.',
            { stockImportGeneration: generation.toString(), orderRevision: order?.revision });
        }
        const oldItems = order ? await readItems(tx, order.id) : [];
        if (new Set(oldItems.map(({ productId }) => productId)).size !== oldItems.length) {
          fail(409, 'ORDER_ITEMS_UNSUPPORTED', 'This historical order contains duplicate active products.');
        }
        const edit = request.kind === 'edit' || creating ? request.body
          : reconciliation?.action.kind === 'edit' ? reconciliation.action.changes : undefined;
        const requested = cancelling ? [] : edit?.items;
        const ids = requested ? [...new Set([...oldItems.map(({ productId }) => productId), ...requested.map(({ productId }) => productId)])] : [];
        const currentProducts = ids.length ? await tx.select(liveProductFields).from(products)
          .innerJoin(companies, eq(products.companyId, companies.id)).where(inArray(products.id, ids)) : [];
        const changes = requested ? planOrderItems(oldItems, requested, currentProducts, generation, order?.revision ?? 0, reconciliation) : [];
        if (reconciliation && !requested) fail(400, 'INVALID_RECONCILIATION', 'Reconciliation requires a stock adjustment.');
        const total = totals(requested && !cancelling ? changes : oldItems);
        const revision = order ? order.revision + 1 : 1;
        let saved: typeof orders.$inferSelect;
        if (creating) {
          [saved] = await tx.insert(orders).values({
            ...total, customerId: request.body.customerId, customerSnapshot: customerSnapshot!,
            createdBy: actorId, status: 'PENDING_BILLING', idempotencyKey: requestId,
            notes: request.body.notes, stockImportGeneration: generation,
          }).returning();
        } else {
          const cancellationReason = request.kind === 'cancel' ? request.body.cancellationReason
            : reconciliation?.action.kind === 'cancel' ? reconciliation.action.cancellationReason : undefined;
          [saved] = await tx.update(orders).set({
            ...total, revision, updatedAt: now, stockImportGeneration: generation,
            ...(edit?.notes !== undefined ? { notes: edit.notes } : {}),
            ...(cancelling ? { status: 'CANCELLED', cancelledAt: now, cancellationReason } : {}),
            billingReconciliationRequired: order!.billingReconciliationRequired || (order!.status === 'BILLED'
              && (cancelling || changes.some((line) => line.quantity !== (line.old?.quantity ?? 0)))),
          }).where(eq(orders.id, order!.id)).returning();
          if (cancelling) await recordStatus(order!, saved, cancellationReason);
        }

        const added = changes.filter((line) => !line.old);
        if (added.length) {
          await tx.insert(orderItems).values(added.map((line) => ({
            id: line.id, orderId: saved.id, productId: line.productId, quantity: line.quantity,
            productNameSnapshot: line.productNameSnapshot, companyNameSnapshot: line.companyNameSnapshot,
            packingSnapshot: line.packingSnapshot, mrpSnapshot: line.mrpSnapshot,
            deductedQuantity: line.deductedQuantity, deductionGeneration: generation,
          })));
        }
        const updated = changes.flatMap((line) => {
          const old = line.old;
          if (!old) return [];
          const quantity = line.quantity || old.quantity;
          const active = cancelling || line.quantity > 0;
          if (old.quantity === quantity && old.active === active && old.deductedQuantity === line.deductedQuantity
              && old.deductionGeneration === generation) return [];
          return [{ id: line.id, quantity, active, deducted_quantity: line.deductedQuantity }];
        });
        if (updated.length) {
          await tx.execute(sql`
            update order_items as item set quantity = entry.quantity, active = entry.active,
              deducted_quantity = entry.deducted_quantity, deduction_generation = ${generation.toString()}::bigint
            from jsonb_to_recordset(${JSON.stringify(updated)}::jsonb)
              as entry(id uuid, quantity integer, active boolean, deducted_quantity integer)
            where item.id = entry.id
          `);
        }

        const adjusted = changes.filter((line) => line.delta !== 0);
        const inventoryRevision = state.revision + (adjusted.length ? 1n : 0n);
        if (adjusted.length) {
          const stockRows = adjusted.map((line) => ({ id: line.productId, quantity: line.stockQuantity }));
          await tx.execute(sql`
            update products as product set stock_quantity = entry.quantity, updated_at = ${now.toISOString()}::timestamptz
            from jsonb_to_recordset(${JSON.stringify(stockRows)}::jsonb) as entry(id uuid, quantity integer)
            where product.id = entry.id
          `);
          await tx.insert(stockMovements).values(adjusted.map((line) => ({
            productId: line.productId, orderItemId: line.id, actorId, quantityDelta: line.delta,
            movementType: reconciliation ? 'order_reconciliation' : `order_${action}`,
            operationKey: `order:${requestId}:${line.productId}`,
          })));
          await tx.update(inventoryState).set({ revision: inventoryRevision, updatedAt: now })
            .where(eq(inventoryState.id, state.id));
        }
        const result = {
          order: { ...orderView(saved), items: (await readItems(tx, saved.id)).map(itemView) },
          inventoryRevision: inventoryRevision.toString(), previousInventoryRevision: state.revision.toString(),
          affectedProducts: adjusted.map((line) => ({ productId: line.productId, stockQuantity: line.stockQuantity, active: line.active })),
        };
        return recordMutation(saved, result, {
            ...(order ? { previousOrder: { ...orderView(order), items: oldItems.map(itemView) } } : {}),
            ...(reconciliation ? { action, reason: reconciliation.reason, restorations: reconciliation.restorations,
              stockImportGeneration: generation.toString() } : {}),
        });
      }, { isolationLevel: 'read committed' });
    },
  };
}
export type OrderStore = ReturnType<typeof createOrderStore>;
