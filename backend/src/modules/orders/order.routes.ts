import { Router, type Response } from 'express';
import type { ZodError } from 'zod';
import { requireAuthentication } from '../auth/router.js';
import type { AuthService } from '../auth/service.js';
import { OrderError } from './order-stock.js';
import type { OrderStore } from './order.service.js';
import { orderBillingAcknowledgement, orderBillingStatus, orderCancel, orderCreate, orderEdit,
  orderId, orderQuery, orderReconcile, statusHistoryQuery, type OrderRequest } from './order.validation.js';

function invalid(res: Response, error: ZodError) {
  res.status(400).json({ error: {
    code: 'INVALID_ORDER_INPUT', message: 'Check the order request fields.',
    details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
  } });
}

export function createOrderRouter(auth: AuthService, store: OrderStore) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    res.vary('Authorization');
    next();
  }, requireAuthentication(auth));
  router.param('id', (_req, res, next, value: string) => {
    const id = orderId.safeParse(value);
    if (!id.success) return invalid(res, id.error);
    res.locals.orderId = id.data;
    next();
  });

  async function mutate(res: Response, input: OrderRequest) {
    try {
      const data = await store.mutate(res.locals.user.id, input);
      res.status(input.kind === 'create' ? 201 : 200).json({ data });
    } catch (error) {
      if (!(error instanceof OrderError)) throw error;
      const { status, code, message, details } = error.failure;
      res.status(status).json({ error: { code, message, details } });
    }
  }

  router.get('/', async (req, res) => {
    const query = orderQuery.safeParse(req.query);
    if (!query.success) return invalid(res, query.error);
    res.json(await store.list(query.data));
  });

  router.get('/:id', async (_req, res) => {
    const order = await store.get(res.locals.orderId);
    if (!order) {
      res.status(404).json({ error: { code: 'ORDER_NOT_FOUND', message: 'Order was not found.' } });
      return;
    }
    res.json({ data: order });
  });

  router.get('/:id/status-history', async (req, res) => {
    const query = statusHistoryQuery.safeParse(req.query);
    if (!query.success) return invalid(res, query.error);
    const history = await store.statusHistory(res.locals.orderId, query.data.page, query.data.limit);
    if (!history) {
      res.status(404).json({ error: { code: 'ORDER_NOT_FOUND', message: 'Order was not found.' } });
      return;
    }
    res.json(history);
  });

  router.get('/:id/invoice', async (_req, res) => {
    const order = await store.get(res.locals.orderId);
    if (!order) {
      res.status(404).json({ error: { code: 'ORDER_NOT_FOUND', message: 'Order was not found.' } });
      return;
    }
    res.json({ data: {
      businessName: 'Maruti Medilife', documentType: 'ORDER_DOCUMENT', officialTaxInvoice: false,
      orderNumber: order.orderNumber, orderDate: order.createdAt, customer: order.customerSnapshot,
      items: order.items.map((item) => ({
        productName: item.productNameSnapshot, companyName: item.companyNameSnapshot, packing: item.packingSnapshot,
        quantity: item.quantity, mrp: item.mrpSnapshot, lineTotal: item.lineTotal,
      })),
      totalQuantity: order.totalQuantity, totalAmount: order.totalAmount,
      status: order.status, externalBillNumber: order.externalBillNumber,
      orderRevision: order.revision, billingReconciliationRequired: order.billingReconciliationRequired,
    } });
  });

  router.post('/', async (req, res) => {
    const body = orderCreate.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);
    await mutate(res, { kind: 'create', body: body.data });
  });

  router.patch('/:id', async (req, res) => {
    const body = orderEdit.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);
    await mutate(res, { kind: 'edit', id: res.locals.orderId, body: body.data });
  });

  router.patch('/:id/status', async (req, res) => {
    const body = orderBillingStatus.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);
    await mutate(res, { kind: 'billingStatus', id: res.locals.orderId, body: body.data });
  });

  router.post('/:id/billing-reconciliation/acknowledge', async (req, res) => {
    const body = orderBillingAcknowledgement.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);
    await mutate(res, { kind: 'billingAcknowledgement', id: res.locals.orderId, body: body.data });
  });

  router.post('/:id/cancel', async (req, res) => {
    const body = orderCancel.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);
    await mutate(res, { kind: 'cancel', id: res.locals.orderId, body: body.data });
  });

  router.post('/:id/reconcile', async (req, res) => {
    const body = orderReconcile.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);
    await mutate(res, { kind: 'reconcile', id: res.locals.orderId, body: body.data });
  });

  return router;
}
