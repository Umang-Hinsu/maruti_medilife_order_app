import type { ImageReference } from '@/features/inventory/presentation';
import { useEffect, useId, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ProductImage } from '@/features/inventory/product-image';
import { formatMrp } from '@/features/inventory/presentation';
import { MAX_QUANTITY, moneyText, paise, readQuantity } from './order-draft';

type Props = {
  mode: 'add' | 'edit';
  name: string;
  company: string;
  packing: string;
  image?: ImageReference;
  mrp: string;
  stock: number;
  currentQuantity: number;
  maximum: number;
  unavailable?: string;
  onConfirm: (quantity: number) => void;
  onClose: () => void;
};

export function ProductQuantityDialog({
  mode, name, company, packing, image, mrp, stock, currentQuantity, maximum, unavailable, onConfirm, onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const errorId = useId();
  const [input, setInput] = useState(mode === 'edit' ? String(currentQuantity) : '1');
  const quantity = readQuantity(input);
  const error = unavailable || (!input ? 'Enter a quantity.'
    : !/^[1-9][0-9]*$/.test(input) ? 'Enter a positive whole quantity.'
    : !quantity ? `Quantity must be at most ${MAX_QUANTITY.toLocaleString('en-IN')}.`
    : maximum < 1 ? 'No quantity is available to add.'
    : quantity > maximum ? `Enter a quantity of ${maximum} or less.` : '');
  const amount = error || !quantity ? undefined : paise(mrp) * BigInt(quantity);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return <dialog ref={dialog} className="confirmation-dialog product-quantity-dialog" aria-labelledby={title} onClose={onClose}>
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!quantity || error) return;
      onConfirm(quantity);
      dialog.current?.close();
    }}>
      <h2 id={title}>{mode === 'add' ? 'Add product quantity' : 'Edit product quantity'}</h2>
      <div className="quantity-product">
        <ProductImage reference={image} />
        <div><strong>{name}</strong><p>{company} · {packing}</p></div>
      </div>
      <dl className="quantity-facts">
        <div><dt>MRP</dt><dd>{formatMrp(mrp)}</dd></div>
        <div><dt>Available stock</dt><dd>{stock}</dd></div>
        <div><dt>Already in order</dt><dd>{currentQuantity}</dd></div>
        <div><dt>{mode === 'add' ? 'Remaining to add' : 'Maximum line quantity'}</dt><dd>{maximum}</dd></div>
      </dl>
      <div className="quantity-stepper">
        <label className="quantity-label">Quantity
          <input autoFocus className="form-input" type="text" inputMode="numeric" pattern="[1-9][0-9]*"
            aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} value={input}
            onChange={(event) => setInput(event.target.value)} />
        </label>
        <Button aria-label="Decrease quantity" disabled={!quantity || quantity <= 1} onClick={() => setInput(String(quantity! - 1))}>
          <Minus size={16} aria-hidden="true" />
        </Button>
        <Button aria-label="Increase quantity" disabled={!quantity || quantity >= maximum} onClick={() => setInput(String(quantity! + 1))}>
          <Plus size={16} aria-hidden="true" />
        </Button>
      </div>
      {error && <p id={errorId} className="order-warning" role="alert">{error}</p>}
      <p className="order-total">Line amount <strong>{amount === undefined ? '—' : formatMrp(moneyText(amount))}</strong></p>
      <div className="dialog-actions">
        <Button onClick={() => dialog.current?.close()}>Cancel</Button>
        <Button type="submit" className="order-primary" disabled={Boolean(error)}>{mode === 'add' ? 'Add to order' : 'Update quantity'}</Button>
      </div>
    </form>
  </dialog>;
}
