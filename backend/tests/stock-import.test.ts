import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { createApp } from '../src/app.js';
import * as schema from '../src/db/schema/index.js';
import { createAuthService } from '../src/modules/auth/service.js';
import { parseProductLedger } from '../src/modules/stock-imports/excel.parser.js';
import { createCatalogReader } from '../src/modules/stock-imports/stock-import.service.js';

type Row = Array<string | number | null>;
const columns = ['Product', 'Packing', 'Closing', 'MRP'];
const total = (value: number): Row => [null, 'Total', value];
const fixture = (rows: Row[], format: 'biff8' | 'xlsx' = 'biff8', header = columns) => {
  const workbook = utils.book_new();
  const worksheet = utils.aoa_to_sheet([[], ['Example metadata'], [], [], [], [], [], header, ...rows]);
  utils.book_append_sheet(workbook, worksheet, 'Sheet1');
  return write(workbook, { type: 'buffer', bookType: format }) as Buffer;
};
const validRows: Row[] = [['A Company'], ['Sample', '10 ML', 0, 7.29], total(0), total(0)];
const actualWorkbook = new URL('../../docs/ProductLedger.XLS', import.meta.url);

describe('ProductLedger validation', () => {
  it.skipIf(!existsSync(actualWorkbook))('parses the private PharmaCare workbook', async () => {
    const result = await parseProductLedger(readFileSync(actualWorkbook));
    if (!result.valid) throw new Error('The private ledger failed validation');
    const { companies, totalProducts, totalClosingStock, worksheet } = result.ledger;
    const products = companies.flatMap((company) => company.products);
    expect(worksheet).toBe('Sheet1');
    expect(products.length).toBeGreaterThan(0);
    expect(totalProducts).toBe(products.length);
    expect(totalClosingStock).toBe(products.reduce((total, product) => total + product.closing, 0));
  });

  it.each(['xlsx', 'biff8'] as const)('accepts zero stock in %s data', async (format) => {
    const result = await parseProductLedger(fixture(validRows, format));
    expect(result).toMatchObject({
      valid: true,
      ledger: {
        format: format === 'biff8' ? 'BIFF' : 'OOXML',
        companies: [{ row: 9, name: 'A Company', products: [{ row: 10, closing: 0, mrp: '7.29' }] }],
      },
    });
  });

  it.each<{
    name: string; rows: Row[]; code: string; row: number | null;
  }>([
    { name: 'normalized duplicate', rows: [['C'], ['Sample', '10 ml', 1, 1], [' sample ', '10  ML', 2, 2], total(3), total(3)], code: 'DUPLICATE_PRODUCT', row: 11 },
    { name: 'negative stock', rows: [['C'], ['P', 'Box', -1, 1], total(0), total(0)], code: 'INVALID_CLOSING', row: 10 },
    { name: 'fractional stock', rows: [['C'], ['P', 'Box', 1.5, 1], total(0), total(0)], code: 'INVALID_CLOSING', row: 10 },
    { name: 'text stock', rows: [['C'], ['P', 'Box', '1', 1], total(0), total(0)], code: 'INVALID_CLOSING', row: 10 },
    { name: 'invalid MRP', rows: [['C'], ['P', 'Box', 1, 1.123], total(0), total(0)], code: 'INVALID_MRP', row: 10 },
    { name: 'malformed product', rows: [['C'], ['P', null, 1, 1], total(0), total(0)], code: 'INVALID_PRODUCT', row: 10 },
    { name: 'incorrect subtotal', rows: [['C'], ['P', 'Box', 1, 1], total(2), total(1)], code: 'INVALID_SUBTOTAL', row: 11 },
    { name: 'incorrect grand total', rows: [['C'], ['P', 'Box', 1, 1], total(1), total(2)], code: 'INVALID_GRAND_TOTAL', row: 12 },
    { name: 'truncated snapshot', rows: [['C'], ['P', 'Box', 1, 1], total(1)], code: 'MISSING_GRAND_TOTAL', row: null },
    { name: 'product outside company', rows: [['P', 'Box', 1, 1], total(0)], code: 'PRODUCT_WITHOUT_COMPANY', row: 9 },
    { name: 'trailing data', rows: [...validRows, ['Other Company']], code: 'TRAILING_DATA', row: 13 },
    { name: 'unexpected column', rows: [['C'], ['P', 'Box', 1, 1, 'Extra'], total(1), total(1)], code: 'UNEXPECTED_COLUMN', row: 10 },
  ])('rejects $name with the affected Excel row', async ({ rows, code, row }) => {
    expect(await parseProductLedger(fixture(rows))).toMatchObject({
      valid: false, errors: expect.arrayContaining([expect.objectContaining({ code, row })]),
    });
  });

  it('rejects missing headers and corrupt or unsupported workbook bytes', async () => {
    const missing = await parseProductLedger(fixture(validRows, 'xlsx', ['Product', 'Packing', 'Closing']));
    const corrupted = fixture(validRows, 'xlsx').subarray(0, 128);
    expect(missing).toMatchObject({ valid: false, errors: [{ code: 'INVALID_HEADERS', row: 8 }] });
    expect(await parseProductLedger(corrupted)).toMatchObject({ valid: false, errors: [{ code: 'INVALID_WORKBOOK', row: null }] });
    expect(await parseProductLedger(Buffer.from('Product,Packing,Closing,MRP'))).toMatchObject({
      valid: false, errors: [{ code: 'UNSUPPORTED_FILE', row: null }],
    });
  });
});

describe('authenticated stock import preview', () => {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  const origin = 'https://frontend.example';
  const auth = createAuthService(() => db, 'integration-test-signing-secret-over-32-characters');
  const file = fixture(validRows);
  const readCatalog = createCatalogReader(() => db);
  const app = createApp(origin, { auth, readCatalog, stockImportMaxBytes: file.length });
  const requestPreview = () => request(app).post('/api/v1/stock-imports/preview');
  const password = 'fixture password for tests';
  let token: string;

  beforeAll(async () => {
    const migrationsFolder = fileURLToPath(new URL('../drizzle/', import.meta.url));
    await migrate(db, { migrationsFolder });
    await db.insert(schema.users).values({ username: 'fixture-user', passwordHash: await bcrypt.hash(password, 4) });
    const login = await request(app).post('/api/v1/auth/login').set('Origin', origin)
      .set('X-CSRF-Protection', '1').send({ username: 'fixture-user', password }).expect(200);
    token = login.body.data.accessToken;
  }, 20_000);

  afterAll(() => pg.close());
  const preview = () => requestPreview().set('Authorization', `Bearer ${token}`);

  it('rejects unauthorized, non-multipart and oversized requests', async () => {
    await requestPreview().attach('file', file, 'ProductLedger.XLS').expect(401);
    await preview().send({}).expect(415);
    await preview().attach('wrong', file, 'ProductLedger.XLS').expect(400);
    await preview().attach('file', Buffer.alloc(file.length + 1), 'ProductLedger.XLS').expect(413);
  });

  it('returns structured validation errors for malformed content', async () => {
    const invalid = Buffer.from('not a workbook');
    const response = await preview().attach('file', invalid, 'ProductLedger.XLS').expect(422);
    expect(response.body).toMatchObject({
      error: { code: 'INVALID_WORKBOOK' },
      data: { fileChecksum: createHash('sha256').update(invalid).digest('hex'),
        validationErrors: [{ row: null, code: 'UNSUPPORTED_FILE' }] },
    });
  });

  it('reports everything as new in an empty catalog and writes no inventory data', async () => {
    const response = await preview().attach('file', file, 'ProductLedger.XLS').expect(200);
    expect(response.body.data).toMatchObject({
      totalCompanies: 1, totalProducts: 1, totalClosingStock: 0, inventoryRevision: '0',
      fileChecksum: createHash('sha256').update(file).digest('hex'),
      newCompanies: { count: 1 }, newProducts: { count: 1 }, missingProducts: { count: 0 },
      warnings: [{ code: 'ZERO_TOTAL_STOCK' }], validationErrors: [],
    });
    expect(await db.select().from(schema.products)).toEqual([]);
    expect(await db.select().from(schema.companies)).toEqual([]);
    expect(await db.select().from(schema.stockImports)).toEqual([]);
  });

  it('reports overlapping changes and leaves the database unchanged', async () => {
    const [main, removed, inactive] = await db.insert(schema.companies).values([
      { name: ' Existing  Company ' }, { name: 'Missing Company' }, { name: 'Returning Company', active: false },
    ]).returning();
    const seeded = (companyId: string, name: string, stockQuantity: number, mrp = '1.00', active = true) =>
      ({ companyId, name, packing: 'Box', stockQuantity, reportedClosing: 99, mrp, active, imagePath: 'fixture.png' });
    await db.insert(schema.products).values([
      seeded(main.id, 'Changed', 5),
      seeded(main.id, 'Missing', 1),
      seeded(main.id, 'Same', 2),
      seeded(main.id, 'Inactive and absent', 1, '1.00', false),
      seeded(removed.id, 'Missing with Company', 1),
      seeded(inactive.id, 'Returning', 2, '1.00', false),
    ]);
    await db.update(schema.inventoryState).set({ revision: 9007199254740993n });
    const getInventory = async () => ({
      companies: await db.select().from(schema.companies),
      products: await db.select().from(schema.products),
      revision: await db.select().from(schema.inventoryState),
      imports: await db.select().from(schema.stockImports),
    });
    const before = await getInventory();
    const changes = fixture([
      ['existing company'], ['CHANGED', 'BOX', 0, 3.25], ['Added', 'Box', 4, 1], ['Same', 'Box', 2, 1], total(6),
      ['Returning company'], ['Returning', 'Box', 3, 1], total(3),
      ['New Company'], ['New Product', 'Box', 1, 1], total(1), total(10),
    ], 'xlsx');
    const changeApp = createApp(origin, { auth, readCatalog });
    const response = await request(changeApp).post('/api/v1/stock-imports/preview')
      .set('Authorization', `Bearer ${token}`).attach('file', changes, 'ProductLedger.XLS').expect(200);
    expect(response.body.data).toMatchObject({
      totalCompanies: 3, totalProducts: 5, totalClosingStock: 10, inventoryRevision: '9007199254740993',
      newCompanies: { count: 1 }, missingCompanies: { count: 1 }, reactivatedCompanies: { count: 1 },
      newProducts: { count: 2 }, missingProducts: { count: 2 }, reactivatedProducts: { count: 1 },
      changedStock: { count: 2, items: [{ name: 'CHANGED', before: 5, after: 0 }, { name: 'Returning', before: 2, after: 3 }] },
      changedMrp: { count: 1, items: [{ name: 'CHANGED', before: '1.00', after: '3.25' }] },
      unchangedProducts: { count: 1, items: [{ name: 'Same' }] },
      warnings: [{ code: 'ACTIVE_CATALOG_ENTRIES_MISSING' }],
    });
    expect(await getInventory()).toEqual(before);
  });
});

