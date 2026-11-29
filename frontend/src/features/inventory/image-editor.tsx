import { useEffect, useRef, useState, type FormEvent } from 'react';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { Button } from '@/components/ui/button';
import { FormInput } from '@/components/ui/form-input';
import { useConnectivity } from '@/hooks/use-connectivity';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { applyProductImageResult } from '@/lib/sync/mutations';
import type { ProductSnapshotRow } from './contracts';
import { validImagePath } from './presentation';
import { ProductImage } from './product-image';

export function ImageEditor({ product, onClose }: { product: ProductSnapshotRow; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const submitted = useRef(false);
  const [path, setPath] = useState(product.imagePath ?? '');
  const [saving, setSaving] = useState(false);
  usePwaUpdateGuard(saving || path !== (product.imagePath ?? ''));
  const [error, setError] = useState('');
  const { onlineOperationsAvailable } = useConnectivity();

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitted.current || !navigator.onLine || !onlineOperationsAvailable) return;
    if (path && !validImagePath(path)) {
      setError('Enter a relative image path with no spaces, URLs, or dot segments.');
      return;
    }
    submitted.current = true;
    setSaving(true);
    setError('');
    try {
      const response = await api.patch<{ data: unknown }>(`/products/${product.id}/image`, { imagePath: path || null });
      await applyProductImageResult(response.data.data);
      dialog.current?.close();
    } catch (error) {
      setError(error instanceof ApiError && error.status === 404
        ? 'This product is no longer available.'
        : 'Could not save the image path. Check the connection and try again.');
    } finally {
      submitted.current = false;
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} className="confirmation-dialog image-editor" aria-labelledby="image-editor-title" onClose={onClose}
      onCancel={(event) => { if (submitted.current) event.preventDefault(); }}>
      <h2 id="image-editor-title">Edit product image</h2>
      <div className="image-editor-product"><ProductImage path={product.imagePath} /><p>{product.name}</p></div>
      <form onSubmit={(event) => void save(event)}>
        <FormInput autoFocus label="Image path" value={path} maxLength={512} onChange={(event) => {
          setPath(event.target.value);
          setError('');
        }} disabled={saving} aria-describedby="image-path-help" error={error || undefined} />
        <p id="image-path-help">Use a relative path such as images/item.png. Leave blank to remove the image.</p>
        {!onlineOperationsAvailable && <p role="status">A connection is required to save.</p>}
        <div className="dialog-actions">
          <Button onClick={() => dialog.current?.close()} disabled={saving}>Cancel</Button>
          <Button type="submit" disabled={saving || !onlineOperationsAvailable}>{saving ? 'Saving…' : 'Save image'}</Button>
        </div>
      </form>
    </dialog>
  );
}

