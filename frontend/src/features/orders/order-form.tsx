import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { useForm } from 'react-hook-form';
import { Link, useBeforeUnload, useBlocker, useNavigate } from 'react-router';
import { Search } from 'lucide-react';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { useConnectivity } from '@/hooks/use-connectivity';
import { useAuth } from '@/stores/auth';
import { CustomerSelector } from '@/features/customers/customer-selector';
import { CustomerForm } from '@/features/customers/customer-form';
import { mutateCustomer, type DuplicateWarning } from '@/features/customers/api';
import { useInventory } from '@/features/inventory/use-inventory';
import { ProductImage } from '@/features/inventory/product-image';
import { formatMrp } from '@/features/inventory/presentation';
import { queryClient } from '@/app/providers/query-client';
import type { OrderDetail } from './contracts';
import { MAX_LINES, MAX_QUANTITY, moneyText, orderDraftSchema, paise, readQuantity } from './order-draft';
import { useOrderSubmission } from './use-order-submission';
import { SubmissionFeedback } from './submission-feedback';
import { ordersKey } from './mutations';
import './orders.css';

type Line = { id: string; name: string; mrp: string; quantity: string };
const initialLines = (order?: OrderDetail): Line[] => order?.items.map((item) => ({
  id: item.productId, name: item.productNameSnapshot, mrp: item.mrpSnapshot, quantity: String(item.quantity),
})) ?? [];

export function OrderForm({ order: initialOrder }: { order?: OrderDetail }) {
  const [order] = useState(initialOrder);
  const navigate = useNavigate();
  const userId = useAuth((state) => state.user?.id);
  const { onlineOperationsAvailable: online } = useConnectivity();
  const { register, getValues, watch, setValue, formState: { isDirty } } = useForm({
    defaultValues: { customerId: order?.customerId ?? '', notes: order?.notes ?? '' },
  });
  const [lines, setLines] = useState(() => initialLines(order));
  const [search, setSearch] = useState('');
  const [company, setCompany] = useState('');
  const [invalid, setInvalid] = useState('');
  const [customerFormKey, setCustomerFormKey] = useState(0);
  const [warnings, setWarnings] = useState<DuplicateWarning[]>([]);
  const customerId = watch('customerId');
  const notes = watch('notes');
  const customerDialog = useRef<HTMLDialogElement>(null);
  const finished = useRef(false);
  const inventory = useInventory('', '');
  const data = inventory?.available ? inventory.data : undefined;
  const products = new Map(data?.products.map((product) => [product.id, product]));
  const companies = new Map(data?.companies.map((row) => [row.id, row.name]));
  const original = new Map(order?.items.map((item) => [item.productId, item]));
  const linesChanged = lines.length !== original.size || lines.some((line) => readQuantity(line.quantity) !== original.get(line.id)?.quantity);
  const submission = useOrderSubmission((saved) => {
    finished.current = true;
    queryClient.setQueryData([...ordersKey, userId, 'detail', saved.id], saved);
    void navigate(`/orders/${saved.id}`, { replace: true, state: { saved: true } });
  });
  const locked = Boolean(submission.busy || submission.uncertain || submission.reconciliation);
  const dirty = isDirty || linesChanged || locked;
  usePwaUpdateGuard(dirty);
  const blocker = useBlocker(({ nextLocation }) => dirty && !finished.current && Boolean(useAuth.getState().user)
    && nextLocation.pathname !== '/login');
  useBeforeUnload((event) => {
    if (dirty && !finished.current) { event.preventDefault(); event.returnValue = ''; }
  });
  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (window.confirm(submission.uncertain
        ? 'The order outcome is unknown. Leaving will discard the ability to retry this submission. Leave?'
        : 'Leave this order and discard unsaved changes?')) blocker.proceed();
      else blocker.reset();
    }
  }, [blocker, submission.uncertain]);

  const effectiveCompany = data && !companies.has(company) ? '' : company;
  const term = useDeferredValue(search);
  const filtering = Boolean(effectiveCompany || term.trim());
  const filtered = useInventory(effectiveCompany, term, filtering);
  const visibleProducts = filtering ? (filtered?.available ? filtered.data.products : undefined) : data?.products;
  const availableLimit = (id: string) => Math.min(MAX_QUANTITY, (original.get(id)?.quantity ?? 0) + (products.get(id)?.stockQuantity ?? 0));
  const lineError = (line: Line) => {
    const quantity = readQuantity(line.quantity);
    if (!quantity) return 'Enter a positive whole quantity.';
    if (quantity > availableLimit(line.id)) return 'The increase exceeds available stock.';
    const current = products.get(line.id);
    if (!original.has(line.id) && current?.mrp !== line.mrp) return current ? 'Review the changed MRP.' : 'This product is no longer available.';
    return '';
  };
  function changeQuantity(id: string, quantity: string) {
    setLines((rows) => rows.map((line) => line.id === id ? { ...line, quantity } : line));
  }
  function addProduct(id: string) {
    const product = products.get(id);
    if (!product) return;
    const existing = lines.find((line) => line.id === id);
    if (existing) {
      const quantity = readQuantity(existing.quantity) ?? 0;
      if (quantity < availableLimit(id)) changeQuantity(id, String(quantity + 1));
    } else if (availableLimit(id) > 0 && lines.length < MAX_LINES) {
      const old = original.get(id);
      setLines((rows) => [...rows, { id, name: old?.productNameSnapshot ?? product.name, mrp: old?.mrpSnapshot ?? product.mrp, quantity: '1' }]);
    }
  }
  function save() {
    if (!online || locked) return;
    const parsed = orderDraftSchema.safeParse(getValues());
    if (!parsed.success || !lines.length || lines.some(lineError)) {
      setInvalid('Select a customer, add at least one valid product, and review quantities and notes.');
      return;
    }
    setInvalid('');
    const items = lines.map((line) => ({
      productId: line.id, quantity: readQuantity(line.quantity)!,
      ...(original.has(line.id) ? {} : { expectedMrp: line.mrp }),
    }));
    const mutationRequestId = crypto.randomUUID();
    if (order) {
      void submission.send({ method: 'patch', path: `/orders/${order.id}`, body: {
        mutationRequestId, expectedOrderRevision: order.revision,
        ...(linesChanged ? { items } : {}), notes: parsed.data.notes || null,
      } });
      return;
    }
    void submission.send({ method: 'post', path: '/orders', body: {
      mutationRequestId, customerId: parsed.data.customerId, items, notes: parsed.data.notes || null,
    } });
  }
  const totalQuantity = lines.reduce((sum, line) => sum + BigInt(readQuantity(line.quantity) ?? 0), 0n);
  const total = lines.reduce((sum, line) => sum + paise(line.mrp) * BigInt(readQuantity(line.quantity) ?? 0), 0n);
  const nameFor = (id: string) => lines.find((line) => line.id === id)?.name ?? original.get(id)?.productNameSnapshot ?? products.get(id)?.name ?? id;
  const valid = Boolean(customerId) && lines.length > 0 && !lines.some(lineError) && notes.trim().length <= 1000;

  return (
    <PageContainer>
      <div className="order-page">
        <PageHeader title={order ? 'Edit order' : 'New order'} />
        {order?.status === 'BILLED' && <p className="order-warning">This order is billed. Changes to its items may require corrections in PharmaCare.</p>}
        {!online && <p className="order-warning" role="status">Order changes require a live API connection.</p>}
        {inventory?.available && inventory.stale && <p className="order-warning" role="status">Cached stock and MRP may be outdated.</p>}
        <div className="order-grid">
          <section className="order-panel" aria-label="Select customer and products">
            <fieldset disabled={locked}>
              {order ? <p><strong>Customer</strong> {order.customerSnapshot?.name ?? 'Customer unavailable'}</p> : (
                <CustomerSelector value={customerId} onChange={(id) => setValue('customerId', id, { shouldDirty: true })}
                  onAdd={online ? () => { setCustomerFormKey((key) => key + 1); customerDialog.current?.showModal(); } : undefined} />
              )}
              {warnings.length > 0 && <p className="order-warning" role="status">The customer was saved. The backend reported possible duplicate matches.</p>}
              <div className="order-filters">
                <label><Search size={17} aria-hidden="true" /> Search products<input className="form-input" type="search" value={search}
                  onChange={(event) => setSearch(event.target.value)} /></label>
                <label>Company<select className="form-input" value={effectiveCompany} onChange={(event) => setCompany(event.target.value)}>
                  <option value="">All companies</option>
                  {data?.companies.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                </select></label>
              </div>
              {!inventory && <p role="status">Loading inventory cache…</p>}
              {inventory && !data && <p role="status">Inventory cache unavailable.</p>}
              {visibleProducts?.length === 0 && <p>No matching products.</p>}
              <ul className="order-products" aria-label="Available products">
                {visibleProducts?.map((product) => (
                  <li key={product.id}><ProductImage path={product.imagePath} />
                    <div><strong>{product.name}</strong><p>{companies.get(product.companyId)} · {product.packing}</p>
                      <p>{formatMrp(product.mrp)} · Stock {product.stockQuantity}</p></div>
                    <Button aria-label={`Add ${product.name}`} onClick={() => addProduct(product.id)}
                      disabled={availableLimit(product.id) <= (readQuantity(lines.find((line) => line.id === product.id)?.quantity ?? '') ?? 0)}>Add</Button>
                  </li>
                ))}
              </ul>
            </fieldset>
          </section>

          <section className="order-panel" aria-label="Current order">
            <h2>Current order</h2>
            <fieldset disabled={locked}>
              {!lines.length && <p>No products added yet.</p>}
              <ul className="order-lines" aria-label="Selected products">{lines.map((line) => {
                const quantity = readQuantity(line.quantity);
                const problem = lineError(line);
                const current = products.get(line.id);
                return <li key={line.id}>
                  <strong>{line.name}</strong>
                  <p>MRP {formatMrp(line.mrp)} · Line total {quantity ? formatMrp(moneyText(paise(line.mrp) * BigInt(quantity))) : '—'}</p>
                  <div className="order-actions">
                    <Button aria-label={`Decrease ${line.name}`} disabled={!quantity || quantity <= 1} onClick={() => changeQuantity(line.id, String(quantity! - 1))}>−</Button>
                    <input className="form-input order-quantity" aria-label={`Quantity for ${line.name}`} inputMode="numeric" value={line.quantity}
                      aria-invalid={Boolean(problem)} onChange={(event) => changeQuantity(line.id, event.target.value)} />
                    <Button aria-label={`Increase ${line.name}`} disabled={!quantity || quantity >= availableLimit(line.id)}
                      onClick={() => changeQuantity(line.id, String(quantity! + 1))}>+</Button>
                    <Button aria-label={`Remove ${line.name}`} onClick={() => setLines((rows) => rows.filter((item) => item.id !== line.id))}>Remove</Button>
                  </div>
                  {problem && <p className="order-warning" role="alert">{problem}</p>}
                  {data && original.has(line.id) && !current && <p className="order-warning">This historical product is no longer active. Its quantity cannot be increased.</p>}
                  {!original.has(line.id) && current && line.mrp !== current.mrp && <Button
                    onClick={() => setLines((rows) => rows.map((item) => item.id === line.id ? { ...item, mrp: current.mrp } : item))}>
                    Accept MRP {formatMrp(current.mrp)}
                  </Button>}
                </li>;
              })}</ul>
              <label>Order notes<textarea className="form-input" maxLength={1000} {...register('notes')} /></label>
            </fieldset>
            <p>Total quantity <strong>{totalQuantity.toString()}</strong></p>
            <p className="order-total">Total amount <strong>{formatMrp(moneyText(total))}</strong></p>
            {invalid && <p role="alert">{invalid}</p>}
            <Button className="order-primary" disabled={!valid || !online || locked} onClick={save}>
              {submission.busy ? 'Saving…' : order ? 'Save changes' : 'Confirm order'}
            </Button>
            {order && <Link to={`/orders/${order.id}`}>Back to order details</Link>}
          </section>
        </div>
        <SubmissionFeedback submission={submission} online={online} nameFor={nameFor} />
        {!order && <dialog ref={customerDialog} className="confirmation-dialog" aria-label="Add customer"
          onCancel={(event) => { if (customerDialog.current?.querySelector('form[aria-busy="true"]')) event.preventDefault(); }}>
          <h2>Add customer</h2>
          <CustomerForm key={customerFormKey} disabled={!online} cancel={() => customerDialog.current?.close()} save={async (input) => {
            const result = await mutateCustomer({ kind: 'create', input });
            setWarnings(result.warnings ?? []);
            setValue('customerId', result.data.id, { shouldDirty: true });
            customerDialog.current?.close();
          }} />
        </dialog>}
      </div>
    </PageContainer>
  );
}

