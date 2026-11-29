import { useRef, useState } from 'react';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormInput } from '@/components/ui/form-input';
import { ApiError } from '@/lib/api/error';
import { customerFormSchema, type CustomerFields, type CustomerInput } from './validation';
import type { Customer } from './contracts';

const fields = [
  ['name', 'Business name'], ['contactPerson', 'Contact person'], ['mobile', 'Mobile number'],
  ['address', 'Address'], ['city', 'City'], ['gstin', 'GSTIN'],
] as const;

export function CustomerForm({ customer, disabled, cancel, save }: {
  customer?: Customer;
  disabled: boolean;
  cancel: () => void;
  save: (input: CustomerInput, changes: Partial<CustomerInput>) => Promise<void>;
}) {
  const [failure, setFailure] = useState('');
  const submitting = useRef(false);
  const { register, handleSubmit, setError, formState: { errors, isSubmitting, isDirty, dirtyFields } } = useForm<CustomerFields>({
    defaultValues: {
      name: customer?.name ?? '', contactPerson: customer?.contactPerson ?? '', mobile: customer?.mobile ?? '',
      city: customer?.city ?? '', address: customer?.address ?? '', gstin: customer?.gstin ?? '',
    },
  });
  usePwaUpdateGuard(isDirty || isSubmitting);
  const submit = handleSubmit(async (raw) => {
    if (disabled || !navigator.onLine) return;
    setFailure('');
    const result = customerFormSchema.safeParse(raw);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = fields.find(([key]) => key === issue.path[0])?.[0];
        if (field) setError(field, { message: issue.message }, { shouldFocus: true });
      }
      return;
    }
    const changes = Object.fromEntries(fields.filter(([key]) => dirtyFields[key]).map(([key]) => [key, result.data[key]]));
    try {
      if (customer && !Object.keys(changes).length) { cancel(); return; }
      await save(result.data, changes);
    } catch (error) {
      if (error instanceof ApiError && error.status === 400 && Array.isArray(error.details)) {
        for (const detail of error.details) {
          const field = fields.find(([key]) => key === detail?.field)?.[0];
          if (field && typeof detail.message === 'string') setError(field, { message: detail.message });
        }
      }
      setFailure(error instanceof ApiError && error.status === 404
        ? 'This customer is no longer available.'
        : 'Could not save the customer. Your changes are still here.');
    }
  });
  return (
    <form className="customer-form" aria-busy={isSubmitting} noValidate onSubmit={(event) => {
      event.preventDefault();
      if (submitting.current) return;
      submitting.current = true;
      void submit(event).finally(() => { submitting.current = false; });
    }}>
      {fields.map(([key, label]) => (
        <FormInput key={key} label={label} error={errors[key]?.message} disabled={isSubmitting}
          required={key === 'name'} inputMode={key === 'mobile' ? 'tel' : undefined} {...register(key)} />
      ))}
      {failure && <p role="alert">{failure}</p>}
      <div className="dialog-actions">
        <Button disabled={isSubmitting} onClick={cancel}>Cancel</Button>
        <Button className="customer-primary" type="submit" disabled={disabled || isSubmitting}>{isSubmitting ? 'Saving…' : 'Save customer'}</Button>
      </div>
    </form>
  );
}
