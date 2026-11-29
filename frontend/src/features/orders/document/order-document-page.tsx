import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageContainer } from '@/components/layout/page';
import { useConnectivity } from '@/hooks/use-connectivity';
import { ApiError } from '@/lib/api/error';
import { orderStatusLabels } from '@/features/billing/status';
import { formatMrp } from '@/features/inventory/presentation';
import { documentStaleTime, useOrderDocument, type OrderDocument } from './api';
import './order-document.css';

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata',
});

export function OrderDocumentPage() {
  const { id = '' } = useParams();
  const { browserOnline, apiReachable } = useConnectivity();
  const [printError, setPrintError] = useState('');
  const { query, validId, newerRevisionKnown } = useOrderDocument(id, browserOnline);
  const document = query.data;
  const stale = Boolean(document && (query.isStale || query.isError || newerRevisionKnown || !browserOnline || apiReachable === false));
  const ready = Boolean(document && !stale && !query.isFetching);
  const error = query.error instanceof ApiError ? query.error : undefined;
  const printAvailable = typeof window.print === 'function';

  function print() {
    if (!ready || !printAvailable || !navigator.onLine) return;
    if (Date.now() - query.dataUpdatedAt >= documentStaleTime) {
      setPrintError('Refresh the document before printing.');
      return;
    }
    try {
      setPrintError('');
      window.print();
    } catch {
      setPrintError('Printing is unavailable here. Open this page in your browser and try again.');
    }
  }

  return <PageContainer><section className="document-route" aria-label="Order document preview" data-print-ready={ready}>
    <div className="document-screen-controls">
      <div className="document-toolbar">
        <Link to={validId ? `/orders/${id}` : '/orders'} className="control document-back">Back to {validId ? 'order details' : 'orders'}</Link>
        <Button className="document-print" onClick={print} disabled={!ready || !printAvailable}>
          <Printer size={18} aria-hidden="true" /> Print
        </Button>
        {validId && <Button disabled={!browserOnline || query.isFetching} onClick={() => { setPrintError(''); void query.refetch(); }}>
          {query.isError ? 'Retry document' : 'Refresh document'}
        </Button>}
      </div>
      <p>Choose Save as PDF in your print dialog if available. If printing is unavailable in the installed app, open this page in your browser.</p>
      {!printAvailable && <p role="status">Printing is unavailable in this view.</p>}
      {printError && <p role="alert">{printError}</p>}
      {!validId && <p role="alert">Invalid order ID.</p>}
      {validId && !browserOnline && !document && <p role="status">Connect to retrieve the order document.</p>}
      {validId && query.isFetching && <p role="status">{document ? 'Refreshing document…' : 'Loading order document…'}</p>}
      {validId && query.isError && <p role="alert">
        {error?.status === 404 ? 'Order not found.' : error?.status === 401 || error?.status === 403
          ? 'Sign in to view this order document.' : 'Could not retrieve a complete order document.'}
      </p>}
      {stale && <p role="status">This preview may be outdated. Refresh it before printing.</p>}
    </div>
    {document && <PrintableDocument document={document} />}
  </section></PageContainer>;
}

function PrintableDocument({ document }: { document: OrderDocument }) {
  const { customer, items } = document;
  const customerFields = customer ? [
    ['Contact person', customer.contactPerson], ['Mobile', customer.mobile], ['Address', customer.address],
    ['City', customer.city], ['GSTIN', customer.gstin],
  ] : [];
  return <article className="order-document" aria-label="Printable order document">
    <header className="print-document-header">
      <h1>{document.businessName}</h1>
      <p>Order Document</p>
    </header>
    {document.status === 'CANCELLED' && <p className="print-cancelled">CANCELLED — This order is no longer active.</p>}
    <dl className="print-document-meta">
      <div><dt>Order number</dt><dd><strong>{document.orderNumber}</strong></dd></div>
      <div><dt>Order date</dt><dd>{dateFormat.format(new Date(document.orderDate))}</dd></div>
      <div><dt>Customer</dt><dd><strong>{customer?.name || 'Customer snapshot unavailable'}</strong></dd></div>
      <div><dt>Status</dt><dd>{orderStatusLabels[document.status]}</dd></div>
      {customerFields.map(([label, value]) => value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      {document.externalBillNumber && <div><dt>PharmaCare bill reference</dt><dd>{document.externalBillNumber}</dd></div>}
    </dl>
    {document.billingReconciliationRequired && <p className="print-reconciliation">External billing reconciliation required in PharmaCare.</p>}
    <table className="print-items" aria-label="Confirmed order items">
      <colgroup><col className="print-index" /><col className="print-product" /><col className="print-pack" />
        <col className="print-qty" /><col className="print-unit" /><col className="print-amount" /></colgroup>
      <thead><tr>
        <th scope="col">No.</th><th scope="col">Product</th><th scope="col">Pack</th>
        <th scope="col">Qty</th><th scope="col">MRP</th><th scope="col">Amount</th>
      </tr></thead>
      <tbody>{items.map((item, index) => <tr key={index}>
        <td>{index + 1}</td><th scope="row">{item.productName}</th><td>{item.packing}</td>
        <td>{item.quantity}</td><td>{formatMrp(item.mrp)}</td><td>{formatMrp(item.lineTotal)}</td>
      </tr>)}</tbody>
    </table>
    <div className="print-document-totals">
      <p><span>Product lines: {items.length}</span><span>Total quantity: {document.totalQuantity}</span></p>
      <p className="print-grand-total"><strong>Grand Total</strong><strong>{formatMrp(document.totalAmount)}</strong></p>
      <footer>Computer-generated order document.<br />Not a tax invoice.</footer>
    </div>
  </article>;
}
