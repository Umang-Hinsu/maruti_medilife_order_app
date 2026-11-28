import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import type { PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { companies, inventoryState, products, stockImports, stockMovements, users } from '../../db/schema/index.js';
import { compareLedger, readCatalogSnapshot } from './stock-import.service.js';
import { readInventoryState, type InventoryDatabase } from '../../db/inventory-state.js';
import type { Ledger } from './stock-import.types.js';

interface Confirmation {
  actorId: string;
  fileName: string;
  fileChecksum: string;
  expectedInventoryRevision: bigint;
  importRequestId: string;
  ledger: Ledger;
}

const importFields = {
  id: stockImports.id, actorId: stockImports.actorId, username: users.username,
  fileName: stockImports.fileName, fileChecksum: stockImports.sha256,
  baseRevision: stockImports.baseRevision, inventoryRevision: stockImports.appliedRevision,
  importedAt: stockImports.appliedAt, counts: stockImports.counts, importRequestId: stockImports.idempotencyKey,
};

function serializeImport<T extends { baseRevision: bigint; inventoryRevision: bigint | null }>(record: T) {
  return { ...record, baseRevision: String(record.baseRevision), inventoryRevision: record.inventoryRevision?.toString() };
}

export function createImportStore<T extends PgQueryResultHKT>(
  getDb: () => InventoryDatabase<T>, now = () => new Date(),
) {
  return {
    confirm(input: Confirmation) {
      return getDb().transaction(async (tx) => {
        const state = await readInventoryState(tx, true);

        const [previous] = await tx.select(importFields).from(stockImports)
          .innerJoin(users, eq(users.id, stockImports.actorId))
          .where(eq(stockImports.idempotencyKey, input.importRequestId));
        if (previous) {
          if (previous.actorId === input.actorId && previous.fileChecksum === input.fileChecksum
              && previous.fileName === input.fileName && previous.baseRevision === input.expectedInventoryRevision
              && previous.importedAt) {
            return { kind: 'applied' as const, data: serializeImport(previous) };
          }
          return { kind: 'requestConflict' as const };
        }
        if (state.revision !== input.expectedInventoryRevision) {
          return { kind: 'stale' as const, inventoryRevision: state.revision.toString() };
        }

        const catalog = await readCatalogSnapshot(tx, input.ledger, state.revision);
        const comparison = compareLedger(input.ledger, catalog);
        if (!comparison.valid) return { kind: 'invalid' as const, errors: comparison.errors, warnings: comparison.warnings };
        const { matches } = comparison;
        const importId = randomUUID();
        const importedAt = now();
        const companyRows = [];
        const productRows = [];
        const movementRows = [];
        let reportedClosingChanges = 0;
        for (const company of input.ledger.companies) {
          const existingCompany = matches.companies.get(company.row);
          const companyId = existingCompany?.id ?? randomUUID();
          if (!existingCompany || !existingCompany.active) companyRows.push({ id: companyId, name: company.name });
          for (const product of company.products) {
            const existing = matches.products.get(product.row);
            const productId = existing?.id ?? randomUUID();
            const delta = product.closing - (existing?.stockQuantity ?? 0);
            if (existing && existing.reportedClosing !== product.closing) reportedClosingChanges++;
            productRows.push({ id: productId, company_id: companyId, name: product.name, packing: product.packing,
              mrp: product.mrp, closing: product.closing });
            if (delta !== 0) movementRows.push({ product_id: productId, delta, operation_key: `${importId}:${productId}` });
          }
        }

        const presentCompanies = new Set([...matches.companies.values()].map(({ id }) => id));
        const presentProducts = new Set([...matches.products.values()].map(({ id }) => id));
        const missingCompanyIds = catalog.companies.filter(({ id, active }) => active && !presentCompanies.has(id)).map(({ id }) => id);
        const missingProductIds = catalog.products.filter(({ id, active }) => active && !presentProducts.has(id)).map(({ id }) => id);
        const counts = {
          totalCompanies: comparison.totalCompanies, totalProducts: comparison.totalProducts,
          totalClosingStock: comparison.totalClosingStock, newCompanies: comparison.newCompanies.count,
          missingCompanies: missingCompanyIds.length, reactivatedCompanies: comparison.reactivatedCompanies.count,
          newProducts: comparison.newProducts.count, missingProducts: missingProductIds.length,
          reactivatedProducts: comparison.reactivatedProducts.count, changedStock: comparison.changedStock.count,
          changedMrp: comparison.changedMrp.count, unchangedProducts: comparison.unchangedProducts.count,
          reportedClosingChanges, stockMovements: movementRows.length,
        };
        const changed = companyRows.length > 0 || counts.newProducts > 0 || counts.reactivatedProducts > 0
          || counts.missingCompanies > 0 || counts.missingProducts > 0 || counts.changedMrp > 0
          || counts.changedStock > 0 || reportedClosingChanges > 0;
        const revision = state.revision + (changed ? 1n : 0n);

        await tx.insert(stockImports).values({
          id: importId, actorId: input.actorId, fileName: input.fileName, sha256: input.fileChecksum,
          status: 'applied', baseRevision: state.revision, appliedRevision: revision,
          counts, idempotencyKey: input.importRequestId, appliedAt: importedAt, ownerReconciledAt: importedAt,
        });
        if (companyRows.length) {
          await tx.execute(sql`
            insert into companies (id, name, active, updated_at)
            select id, name, true, ${importedAt.toISOString()}::timestamptz
            from jsonb_to_recordset(${JSON.stringify(companyRows)}::jsonb) as incoming(id uuid, name text)
            on conflict (id) do update set active = true, updated_at = excluded.updated_at
          `);
        }
        await tx.execute(sql`
          insert into products (id, company_id, name, packing, mrp, reported_closing, stock_quantity, active, last_seen_import_id, updated_at)
          select id, company_id, name, packing, mrp, closing, closing, true, ${importId}::uuid, ${importedAt.toISOString()}::timestamptz
          from jsonb_to_recordset(${JSON.stringify(productRows)}::jsonb)
            as incoming(id uuid, company_id uuid, name text, packing text, mrp numeric, closing integer)
          on conflict (id) do update set
            mrp = excluded.mrp, reported_closing = excluded.reported_closing, stock_quantity = excluded.stock_quantity,
            active = true, last_seen_import_id = excluded.last_seen_import_id,
            updated_at = case when
              (products.mrp, products.reported_closing, products.stock_quantity, products.active)
              is distinct from (excluded.mrp, excluded.reported_closing, excluded.stock_quantity, excluded.active)
              then excluded.updated_at else products.updated_at end
        `);
        if (missingProductIds.length) {
          await tx.update(products).set({ active: false, updatedAt: importedAt }).where(sql`
            ${products.id} in (select jsonb_array_elements_text(${JSON.stringify(missingProductIds)}::jsonb)::uuid)
          `);
        }
        if (missingCompanyIds.length) {
          await tx.update(companies).set({ active: false, updatedAt: importedAt }).where(sql`
            ${companies.id} in (select jsonb_array_elements_text(${JSON.stringify(missingCompanyIds)}::jsonb)::uuid)
          `);
        }
        if (movementRows.length) {
          await tx.insert(stockMovements).select(sql`
            select gen_random_uuid(), product_id, null::uuid, ${importId}::uuid, ${input.actorId}::uuid,
              delta, 'stock_import', operation_key, ${importedAt.toISOString()}::timestamptz
            from jsonb_to_recordset(${JSON.stringify(movementRows)}::jsonb)
              as incoming(product_id uuid, delta integer, operation_key text)
          `);
        }
        await tx.update(inventoryState).set({
          stockImportGeneration: state.stockImportGeneration + 1n,
          ...(changed ? { revision, updatedAt: importedAt } : {}),
        }).where(eq(inventoryState.id, state.id));
        const [result] = await tx.select(importFields).from(stockImports).innerJoin(users, eq(users.id, stockImports.actorId))
          .where(eq(stockImports.id, importId));
        return { kind: 'applied' as const, data: serializeImport(result) };
      }, { isolationLevel: 'read committed' });
    },

    async list(page: number, limit: number) {
      const rows = await getDb().select(importFields).from(stockImports).innerJoin(users, eq(users.id, stockImports.actorId))
        .where(isNotNull(stockImports.appliedAt)).orderBy(desc(stockImports.appliedAt), desc(stockImports.id))
        .limit(limit + 1).offset((page - 1) * limit);
      return { data: rows.slice(0, limit).map(serializeImport), pagination: { page, limit, hasMore: rows.length > limit } };
    },

    async get(id: string) {
      const [row] = await getDb().select(importFields).from(stockImports).innerJoin(users, eq(users.id, stockImports.actorId))
        .where(and(eq(stockImports.id, id), isNotNull(stockImports.appliedAt)));
      return row ? serializeImport(row) : undefined;
    },
  };
}

export type ImportStore = ReturnType<typeof createImportStore>;

