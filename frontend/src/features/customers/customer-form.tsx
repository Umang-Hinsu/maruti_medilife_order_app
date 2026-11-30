import { useId, useRef, useState } from 'react';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormInput } from '@/components/ui/form-input';
import { ApiError } from '@/lib/api/error';
import { customerFormSchema, type CustomerFields, type CustomerInput } from './validation';
import type { Customer } from './contracts';

const fields = ['name', 'address'] as const;

export function CustomerForm({ customer, disabled, cancel, save }: {
  customer?: Customer;
  disabled: boolean;
  cancel: () => void;
  save: (input: CustomerInput, changes: Partial<CustomerInput>) => Promise<void>;
}) {
  const [failure, setFailure] = useState('');
  const addressId = useId();
  const submitting = useRef(false);
  const { register, handleSubmit, setError, formState: { errors, isSubmitting, isDirty, dirtyFields } } = useForm<CustomerFields>({
    defaultValues: {
      name: customer?.name ?? '', address: customer?.address ?? '',
    },
  });
  usePwaUpdateGuard(isDirty || isSubmitting);
  const submit = handleSubmit(async (raw) => {
    if (disabled || !navigator.onLine) return;
    setFailure('');
    const result = customerFormSchema.safeParse(raw);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = fields.find((key) => key === issue.path[0]);
        if (field) setError(field, { message: issue.message }, { shouldFocus: true });
      }
      return;
    }
    const changes = Object.fromEntries(fields.filter((key) => dirtyFields[key]).map((key) => [key, result.data[key]]));
    try {
      if (customer && !Object.keys(changes).length) { cancel(); return; }
      await save(result.data, changes);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 400 && error.code === 'INVALID_CUSTOMER_INPUT') {
          if (Array.isArray(error.details)) {
            for (const detail of error.details) {
              const field = fields.find((key) => key === detail?.field);
              if (field && typeof detail.message === 'string') setError(field, { message: detail.message });
            }
          }
          setFailure('Check the customer fields and try again.');
          return;
        }
        if (error.status === 401) setFailure('Your session expired. Sign in again before saving.');
        else if (error.status === 403) setFailure('The server rejected this customer request.');
        else if (error.status === 404) setFailure('The customer or customer endpoint is unavailable.');
        else if (error.status === 429) setFailure('Too many requests. Wait a moment before saving again.');
        else if (error.status && error.status >= 500) setFailure('The server could not save the customer. Your changes are still here.');
        else if (error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR') {
          setFailure('The save could not be confirmed. Check the customer list before trying again.');
        } else setFailure('Could not save the customer. Your changes are still here.');
        return;
      }
      setFailure('Could not save the customer. Your changes are still here.');
    }
  });
  return (
    <form className="customer-form" aria-busy={isSubmitting} noValidate onSubmit={(event) => {
      event.preventDefault();
      if (submitting.current) return;
      submitting.current = true;
      void submit(event).finally(() => { submitting.current = false; });
    }}>
      <FormInput label="Party Name" error={errors.name?.message} disabled={isSubmitting} required {...register('name')} />
      <div className="form-field">
        <label htmlFor={addressId}>Address (optional)</label>
        <textarea id={addressId} className="form-input" rows={3} disabled={isSubmitting}
          aria-invalid={Boolean(errors.address)} aria-describedby={errors.address ? `${addressId}-error` : undefined}
          {...register('address')} />
        {errors.address && <p id={`${addressId}-error`} role="alert">{errors.address.message}</p>}
      </div>
      {failure && <p role="alert">{failure}</p>}
      <div className="dialog-actions">
        <Button disabled={isSubmitting} onClick={cancel}>Cancel</Button>
        <Button className="customer-primary" type="submit" disabled={disabled || isSubmitting}>{isSubmitting ? 'Saving…' : 'Save customer'}</Button>
      </div>
    </form>
  );
}
