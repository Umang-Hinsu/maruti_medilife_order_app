import { CloudUpload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useBlocker, useBeforeUnload } from 'react-router';
import { Button } from '@/components/ui/button';
import { useConnectivity } from '@/hooks/use-connectivity';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { imageDeltaSchema, older } from '@/lib/sync/contracts';
import { applyProductImageResult } from '@/lib/sync/mutations';
import { getCachedProduct } from '@/lib/sync/repository';
import { refreshCaches } from '@/lib/sync/service';
import { useAuth } from '@/stores/auth';
import { compressProductImage } from './compress-product-image';
import type { ProductSnapshotRow } from './contracts';
import '../stock-import/stock-import.css';

type Selection = Awaited<ReturnType<typeof compressProductImage>> & { name: string; originalSize: number; version: string; url: string };
type Operation = { requestId: string; version: string; file?: Blob };
const unresolvedOperations = new Map<string, Operation>();
const uncertainMessage = 'The outcome could not be confirmed. Retry the same image operation.';
useAuth.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id) unresolvedOperations.clear();
});
const bytes = (size: number) => size < 1000 ? `${size} B` : `${(size / 1000).toFixed(1)} KB`;

export function ProductImageManagement({ product }: { product: ProductSnapshotRow }) {
  const hasImage = Boolean(product.imagePath || product.imageUrl);
  const version = product.imageVersion ?? '0';
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const compression = useRef<AbortController>(null);
  const upload = useRef<AbortController>(null);
  const [selection, setSelection] = useState<Selection>();
  const [compressing, setCompressing] = useState(false);
  const [action, setAction] = useState<{ mode: 'replace' | 'remove'; version: string }>();
  const [busy, setBusy] = useState('');
  const [uncertain, setUncertain] = useState(() => unresolvedOperations.get(product.id));
  const [notice, setNotice] = useState('');
  const [error, setError] = useState(() => unresolvedOperations.has(product.id) ? uncertainMessage : '');
  const [review, setReview] = useState(false);
  const { browserOnline, onlineOperationsAvailable } = useConnectivity();
  const locked = Boolean(busy || uncertain);
  const changed = Boolean(selection && selection.version !== version);
  usePwaUpdateGuard(Boolean((selection && !uncertain) || compressing || busy || action));
  const blocker = useBlocker(({ nextLocation }) => Boolean(busy) && Boolean(useAuth.getState().user) && nextLocation.pathname !== '/login');
  useEffect(() => { if (blocker.state === 'blocked') blocker.reset(); }, [blocker]);
  useBeforeUnload((event) => { if (busy) event.preventDefault(); });
  useEffect(() => () => { compression.current?.abort(); upload.current?.abort(); }, []);
  const preview = selection?.url;
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function rememberUncertain(operation?: Operation) {
    if (operation) unresolvedOperations.set(product.id, operation);
    else unresolvedOperations.delete(product.id);
    setUncertain(operation);
  }

  async function choose(files: FileList | null) {
    if (locked || !files?.length) return;
    if (files.length !== 1) { setError('Choose one image.'); return; }
    const file = files[0];
    if (input.current) input.current.value = '';
    compression.current?.abort();
    const controller = new AbortController();
    compression.current = controller;
    setError('');
    setNotice('');
    setCompressing(true);
    try {
      const resized = await compressProductImage(file, controller.signal);
      if (controller.signal.aborted) return;
      setSelection({ ...resized, name: file.name, originalSize: file.size, version, url: URL.createObjectURL(resized.blob) });
      setReview(false);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'The image could not be compressed.');
    } finally {
      if (!controller.signal.aborted) setCompressing(false);
    }
  }

  async function submit(operation: Operation) {
    if (upload.current || !browserOnline || (!uncertain && !onlineOperationsAvailable)) return;
    const controller = new AbortController();
    upload.current = controller;
    setBusy(operation.file ? 'Uploading image' : 'Removing image');
    setError('');
    setNotice('');
    try {
      const fields = { expectedImageVersion: operation.version, mutationRequestId: operation.requestId };
      let data: unknown;
      const path = `/products/${product.id}/image`;
      const headers = { 'X-CSRF-Protection': '1' };
      if (operation.file) {
        const body = new FormData();
        for (const [key, value] of Object.entries(fields)) body.append(key, value);
        body.append('image', operation.file, 'product.webp');
        const response = await api.post<{ data: unknown }>(path, body, {
          headers, signal: controller.signal, timeout: 60_000,
          onUploadProgress: ({ loaded, total }) => {
            if (controller.signal.aborted) return;
            setBusy(total && loaded >= total ? 'Waiting for image confirmation'
              : total ? `Uploading image (${Math.floor(100 * loaded / total)}%)` : 'Uploading image');
          },
        });
        data = response.data.data;
      } else {
        data = (await api.delete<{ data: unknown }>(path, { data: fields, headers, signal: controller.signal, timeout: 60_000 })).data.data;
      }
      if (controller.signal.aborted) return;
      const parsed = imageDeltaSchema.safeParse(data);
      if (!parsed.success || parsed.data.id !== product.id || parsed.data.imageVersion === undefined
        || parsed.data.imageUrl === undefined || parsed.data.imageUpdatedAt === undefined) {
        rememberUncertain(operation);
        setError('The server response could not be verified. Retry the same operation.');
        return;
      }
      rememberUncertain();
      setReview(false);
      setSelection(undefined);
      await applyProductImageResult(data).catch(() => undefined);
      if (controller.signal.aborted) return;
      const local = await getCachedProduct(product.id).catch(() => undefined);
      if (controller.signal.aborted) return;
      const savedVersion = local?.available && local.data?.imageVersion;
      setNotice(savedVersion && !older(savedVersion, parsed.data.imageVersion)
        ? operation.file ? 'Product image saved.' : 'Product image removed.'
        : 'The server saved the change. Local product data still needs refreshing.');
    } catch (failure) {
      if (controller.signal.aborted) return;
      const apiError = failure instanceof ApiError ? failure : undefined;
      const code = apiError?.code;
      if (!apiError || ['NETWORK_ERROR', 'TIMEOUT', 'REQUEST_FAILED', 'IMAGE_MUTATION_PENDING', 'INTERNAL_ERROR'].includes(code ?? '')
        || (code?.startsWith('HTTP_') && (apiError.status ?? 0) >= 500)
        || (uncertain && [401, 403, 429].includes(apiError.status ?? 0))) {
        rememberUncertain(operation);
        setError(uncertainMessage);
      } else {
        rememberUncertain();
        setError(apiError.message);
        if (code === 'IMAGE_VERSION_CONFLICT' || code === 'IMAGE_UPLOAD_UNRESOLVED') {
          setReview(true);
          await refreshCaches();
        }
      }
    } finally {
      if (upload.current === controller) upload.current = null;
      if (!controller.signal.aborted) setBusy('');
    }
  }

  function execute(mode: 'add' | 'replace' | 'remove', expected: string) {
    if (locked || compressing || !onlineOperationsAvailable || (mode !== 'remove' && (!selection || review || changed))) return;
    void submit({ requestId: crypto.randomUUID(), version: expected, file: mode === 'remove' ? undefined : selection?.blob });
  }

  function confirm(mode: 'replace' | 'remove') {
    setAction({ mode, version: mode === 'replace' ? selection!.version : version });
    dialog.current?.showModal();
  }

  return <section className="import-panel product-image-management" aria-labelledby="image-management-title">
    <h2 id="image-management-title">Product image</h2>
    <div className="import-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
      event.preventDefault();
      void choose(event.dataTransfer.files);
    }}>
      <CloudUpload size={40} aria-hidden="true" />
      <strong>Drag and drop a product image</strong>
      <input ref={input} hidden type="file" accept="image/jpeg,image/png,image/webp" aria-label="Product image file"
        disabled={locked} onChange={(event) => void choose(event.currentTarget.files)} />
      <Button className="import-primary" disabled={locked} onClick={() => input.current?.click()}>Choose image</Button>
      <small>JPG, JPEG, PNG or WebP · Up to 5 MB</small>
    </div>
    {compressing && <p role="status">Compressing image…</p>}
    {selection && <div className="import-selected">
      {preview && <span className="product-image"><img src={preview} alt="Selected image preview" decoding="async" /></span>}
      <div><strong>{selection.name}</strong>
        <p>Original {bytes(selection.originalSize)} · WebP {bytes(selection.blob.size)}</p>
        <p>{selection.width} × {selection.height} pixels</p>
      </div>
      <Button disabled={locked || compressing} onClick={() => { setSelection(undefined); setError(''); setReview(false); }}>Clear selection</Button>
    </div>}
    {!onlineOperationsAvailable && <p role="status">A live connection is required to change the saved image.</p>}
    {error && <p className="import-note" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {busy && <p role="status">{busy}…</p>}
    {selection && (changed || review) && !locked && <div className="import-note">
      <p>Review the saved image before continuing with this selection.</p>
      <Button onClick={() => { setSelection({ ...selection, version }); setReview(false); setError(''); }}>Use current image version</Button>
    </div>}
    <div className="import-actions">
      <Button className="import-primary" disabled={!selection || compressing || locked || changed || review || !onlineOperationsAvailable}
        onClick={() => hasImage ? confirm('replace') : execute('add', selection!.version)}>{hasImage ? 'Replace image' : 'Add image'}</Button>
      <Button className="product-image-remove" disabled={!hasImage || locked || compressing || !onlineOperationsAvailable}
        onClick={() => confirm('remove')}>Remove image</Button>
      {uncertain && <Button disabled={Boolean(busy) || !browserOnline} onClick={() => void submit(uncertain)}>Retry image operation</Button>}
    </div>
    <dialog className="confirmation-dialog" ref={dialog} aria-labelledby="product-image-action-title" onClose={() => setAction(undefined)}>
      <h2 id="product-image-action-title">{action?.mode === 'remove' ? 'Remove this product image?' : 'Replace this product image?'}</h2>
      <p>{action?.mode === 'remove' ? 'The image will be removed from this product. Product information and stock will remain unchanged.'
        : 'The selected image will replace the saved photo after confirmation.'}</p>
      <div className="dialog-actions">
        <Button autoFocus onClick={() => dialog.current?.close()}>Cancel</Button>
        <Button className={action?.mode === 'remove' ? 'product-image-remove' : 'import-primary'} onClick={() => {
          if (action) execute(action.mode, action.version);
          dialog.current?.close();
        }}>{action?.mode === 'remove' ? 'Confirm removal' : 'Confirm replacement'}</Button>
      </div>
    </dialog>
  </section>;
}
