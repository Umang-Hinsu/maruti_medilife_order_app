import { useId, useRef } from 'react';
import { Button } from './button';

export function ConfirmationDialog({ trigger, title, message, confirmLabel, onConfirm }: {
  trigger: string;
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  return (
    <>
      <Button onClick={() => {
        if (!dialog.current) return;
        dialog.current.returnValue = '';
        dialog.current.showModal();
      }}>{trigger}</Button>
      <dialog ref={dialog} className="confirmation-dialog" aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-message`} onClose={(event) => {
          if (event.currentTarget.returnValue === 'confirm') onConfirm();
        }}>
        <h2 id={`${id}-title`}>{title}</h2>
        <p id={`${id}-message`}>{message}</p>
        <form method="dialog" className="dialog-actions">
          <Button type="submit" value="cancel" autoFocus>Cancel</Button>
          <Button type="submit" value="confirm">{confirmLabel}</Button>
        </form>
      </dialog>
    </>
  );
}
