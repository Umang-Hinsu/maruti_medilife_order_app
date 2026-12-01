import { useId, useRef, type Ref } from 'react';
import { Button } from './button';

type PromptProps = {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
};

export function ConfirmationDialog({ trigger, ...prompt }: PromptProps & { trigger: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <Button onClick={() => {
        if (!dialog.current) return;
        dialog.current.returnValue = '';
        dialog.current.showModal();
      }}>{trigger}</Button>
      <ConfirmationPrompt ref={dialog} {...prompt} />
    </>
  );
}

export function ConfirmationPrompt({ ref, title, message, confirmLabel, confirmClass, onConfirm }: PromptProps & {
  ref: Ref<HTMLDialogElement>;
  confirmClass?: string;
}) {
  const id = useId();
  return <dialog ref={ref} className="confirmation-dialog" aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-message`} onClose={(event) => {
          if (event.currentTarget.returnValue === 'confirm') onConfirm();
        }}>
        <h2 id={`${id}-title`}>{title}</h2>
        <p id={`${id}-message`}>{message}</p>
        <form method="dialog" className="dialog-actions">
          <Button type="submit" value="cancel" autoFocus>Cancel</Button>
          <Button className={confirmClass} type="submit" value="confirm">{confirmLabel}</Button>
        </form>
      </dialog>;
}
