import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { AsyncLocalStorage } from 'node:async_hooks';
import bcrypt from 'bcryptjs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { createApp } from '../../dist/src/app.js';
import * as schema from '../../dist/src/db/schema/index.js';
import { createCatalogStore } from '../../dist/src/modules/catalog/catalog.service.js';
import { createDashboardStore } from '../../dist/src/modules/dashboard/dashboard.service.js';
import { createImportStore } from '../../dist/src/modules/stock-imports/stock-import.confirmation.js';
import { createCatalogReader } from '../../dist/src/modules/stock-imports/stock-import.service.js';
import { createOrderStore } from '../../dist/src/modules/orders/order.service.js';
import { createCustomerStore } from '../../dist/src/modules/customers/customer.service.js';
import { createSyncVersionReader } from '../../dist/src/modules/sync/sync.routes.js';
import { createAuthService } from '../../dist/src/modules/auth/service.js';

export async function startAuthBrowserServer() {
  const pg = new PGlite();
  const requestQueries = new AsyncLocalStorage();
  const db = drizzle(pg, { schema, logger: {
    logQuery() {
      const counts = requestQueries.getStore();
      if (counts) counts.total++;
    },
  } });
  try {
    await migrate(db, { migrationsFolder: fileURLToPath(new URL('../../drizzle/', import.meta.url)) });
    // Existing browser scenarios start from synthetic revision zero. The migration upgrade has its own regression test.
    await db.update(schema.customerState).set({ revision: 0n });
    const passwordHash = await bcrypt.hash('test-only password', 4);
    const [firstUser, secondUser] = await db.insert(schema.users).values([
      { username: 'browser-active', passwordHash },
      { username: 'browser-other', passwordHash },
      { username: 'browser-inactive', passwordHash, active: false },
    ]).returning();

    const [company] = await db.insert(schema.companies).values({ name: 'Fixture Pharma' }).returning();
    const [availableProduct] = await db.insert(schema.products).values([
      { companyId: company.id, name: 'Zero Stock', packing: '10', reportedClosing: 0, stockQuantity: 0, mrp: '12.30', imagePath: 'images/zero.png' },
      { companyId: company.id, name: 'Available Stock', packing: '5', reportedClosing: 5, stockQuantity: 5, mrp: '7.50' },
      { companyId: company.id, name: 'Inactive Stock', packing: '1', reportedClosing: 0, stockQuantity: 0, mrp: '1.00', active: false },
    ]).returning();
    const [customer] = await db.insert(schema.customers).values([
      { name: 'Fixture Customer', address: 'Fixture address' },
      { name: 'Inactive Customer', active: false },
    ]).returning();
    const customerSnapshot = { name: customer.name, address: customer.address };
    const seededOrders = await db.insert(schema.orders).values([
      { customerId: customer.id, customerSnapshot, totalAmount: '15.00', totalQuantity: 2n, createdBy: firstUser.id, status: 'PENDING_BILLING', orderNumber: 'ORD-FIXTURE-PENDING', idempotencyKey: 'fixture-pending' },
      { customerId: customer.id, customerSnapshot, totalAmount: '15.00', totalQuantity: 2n, createdBy: secondUser.id, status: 'BILLED', orderNumber: 'ORD-FIXTURE-BILLED', idempotencyKey: 'fixture-billed' },
      { customerId: customer.id, customerSnapshot, totalAmount: '15.00', totalQuantity: 2n, createdBy: secondUser.id, status: 'CANCELLED', orderNumber: 'ORD-FIXTURE-CANCELLED', externalBillNumber: 'PH-FIXTURE', billingReconciliationRequired: true, idempotencyKey: 'fixture-cancelled' },
    ]).returning();
    await db.insert(schema.orderItems).values(seededOrders.map((order) => ({
      orderId: order.id, productId: availableProduct.id, quantity: 2,
      productNameSnapshot: 'Historical stock item', packingSnapshot: '5 tablets',
      companyNameSnapshot: 'Historical company', mrpSnapshot: '7.50',
    })));

    const auth = createAuthService(() => db, 'isolated browser fixture signing key');
    const app = createApp('http://localhost:5301', {
      auth, secureCookies: false,
      catalog: createCatalogStore(() => db),
      dashboard: createDashboardStore(() => db),
      orders: createOrderStore(() => db),
      readCatalog: createCatalogReader(() => db),
      importStore: createImportStore(() => db),
      customers: createCustomerStore(() => db),
      readSyncVersion: createSyncVersionReader(() => db),
    });
    // Each test uses a different client address while exercising the real login limiter.
    app.set('trust proxy', 'loopback');
    const server = createServer((request, response) => {
      if (request.method === 'POST' && request.url?.startsWith('/api/v1/stock-imports/')) {
        response.setHeader('X-Fixture-Request-Length', request.headers['content-length'] ?? '0');
      }
      const counts = { total: 0 };
      const writeHead = response.writeHead;
      response.writeHead = function (...args) {
        this.setHeader('X-Fixture-SQL-Statements', String(counts.total));
        return writeHead.apply(this, args);
      };
      requestQueries.run(counts, () => app(request, response));
    }).listen(5300, '127.0.0.1');
    await once(server, 'listening');
    return async () => {
      await new Promise((resolve) => server.close(resolve));
      await pg.close();
    };
  } catch (error) {
    await pg.close();
    throw error;
  }
}
