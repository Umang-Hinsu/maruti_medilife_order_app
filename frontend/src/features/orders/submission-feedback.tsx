import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { FormInput } from '@/components/ui/form-input';
import type { useOrderSubmission } from './use-order-submission';

type Submission = ReturnType<typeof useOrderSubmission>;
type Reconciliation = NonNullable<Submission['reconciliation']>;

export function SubmissionFeedback({ submission, online, nameFor }: {
  submission: Submission;
  online: boolean;
  nameFor: (id: string) => string;
}) {
  const { error, uncertain, reconciliation, busy } = submission;
  const details = error?.details;
  const productId = details && typeof details === 'object' && 'productId' in details && typeof details.productId === 'string'
    ? details.productId : undefined;
  return (
    <>
      {error && <p role="alert" className="order-warning">
        {productId && `${nameFor(productId)}: `}{error.message}
        {error.code === 'PRICE_CHANGED' && ' Review and accept the latest MRP before submitting again.'}
        {error.code === 'INSUFFICIENT_STOCK' && ' Review current availability and adjust the quantity.'}
        {error.code === 'ORDER_VERSION_CONFLICT' && ' Open the latest order details before applying further edits.'}
      </p>}
      {uncertain && <div className="order-warning" role="status">
        <p>The server outcome is unknown. Retry the original submission to check it before making changes.</p>
        <Button disabled={!online || busy} onClick={() => void submission.send(uncertain)}>{busy ? 'Checking…' : 'Retry original submission'}</Button>
      </div>}
      {reconciliation && !uncertain && <RestorationForm key={reconciliation.stockImportGeneration + ':' + reconciliation.orderRevision}
        assessment={reconciliation} submission={submission} online={online} nameFor={nameFor} />}
    </>
  );
}

function RestorationForm({ assessment, submission, online, nameFor }: {
  assessment: Reconciliation; submission: Submission; online: boolean; nameFor: (id: string) => string;
}) {
  const [decision, setDecision] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  function confirm(event: FormEvent) {
    event.preventDefault();
    const restorations = assessment.products.map(({ productId, quantity }) => {
      const raw = decision[productId] ?? '';
      return { productId, quantity: /^\d+$/.test(raw) && Number(raw) <= quantity ? Number(raw) : -1 };
    });
    if (!online || submission.busy || !reason.trim() || restorations.some(({ quantity }) => quantity < 0)) return;
    void submission.reconcile(reason.trim(), restorations);
  }
  return (
    <form className="order-panel order-restoration" onSubmit={confirm}>
      <h2>Stock reconciliation required</h2>
      <p>Review each ambiguous quantity against the latest import and PharmaCare before choosing how much to restore.</p>
      {assessment.products.map(({ productId, quantity, automaticRestoreQuantity }) => (
        <FormInput key={productId} label={`${nameFor(productId)} – restore 0–${quantity} (${automaticRestoreQuantity} already accounted for)`}
          type="number" min={0} max={quantity} step={1} required inputMode="numeric" value={decision[productId] ?? ''}
          onChange={(event) => setDecision({ ...decision, [productId]: event.target.value })} />
      ))}
      <FormInput label="Reconciliation reason" required maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} />
      <div className="order-actions"><Button disabled={submission.busy} onClick={submission.dismissReconciliation}>Back to order</Button>
        <Button type="submit" className="order-primary" disabled={!online || submission.busy}>Confirm audited restoration</Button></div>
    </form>
  );
}
