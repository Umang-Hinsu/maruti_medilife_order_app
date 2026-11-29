import { useId, type ComponentProps } from 'react';

export function FormInput({ label, error, id, ...props }: ComponentProps<'input'> & {
  label: string;
  error?: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const description = [props['aria-describedby'], error && `${inputId}-error`].filter(Boolean).join(' ');
  return (
    <div className="form-field">
      <label htmlFor={inputId}>{label}</label>
      <input {...props} id={inputId} className={`form-input ${props.className ?? ''}`}
        aria-invalid={error ? true : props['aria-invalid']} aria-describedby={description || undefined} />
      {error && <p id={`${inputId}-error`} role="alert">{error}</p>}
    </div>
  );
}
