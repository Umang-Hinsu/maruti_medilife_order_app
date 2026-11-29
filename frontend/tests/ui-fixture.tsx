import { useState } from 'react';
import { CustomerSelector } from '@/features/customers/customer-selector';
import { createRoot } from 'react-dom/client';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';

export function mountDialog(container: HTMLElement) {
  createRoot(container).render(
    <ConfirmationDialog trigger="Review action" title="Confirm action" message="Apply the change?"
      confirmLabel="Apply" onConfirm={() => { container.dataset.confirmed = 'true'; }} />,
  );
}

function SelectorFixture() {
  const [value, setValue] = useState('');
  return <CustomerSelector value={value} onChange={setValue} />;
}

export function mountCustomerSelector(container: HTMLElement) {
  createRoot(container).render(<SelectorFixture />);
}
