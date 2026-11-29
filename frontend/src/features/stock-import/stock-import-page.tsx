import { useEffect, useRef, useState } from 'react';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { CloudUpload, FileSpreadsheet } from 'lucide-react';
import { useBeforeUnload, useBlocker } from 'react-router';
import { Button } from '@/components/ui/button';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { queryClient } from '@/app/providers/query-client';
import { useConnectivity } from '@/hooks/use-connectivity';
import { useAuth } from '@/stores/auth';
import { ApiError } from '@/lib/api/error';
import { applyImportResult } from '@/lib/sync/mutations';
import { currentSyncScope, refreshCaches } from '@/lib/sync/service';
import { scoped, validMetadata } from '@/lib/sync/storage';
import { confirmImport, maxImportBytes, previewImport, stockImportsKey, type ImportAttempt } from './api';
import type { StockImportPreview, StockImportResult } from './contracts';
import { ImportHistory, importDate } from './import-history';
import { ImportPreview, ImportResultCounts, invalidWorkbook, PreviewTotals, WorkbookIssues } from './import-summary';
import './stock-import.css';

async function cacheContainsRevision(revision: string) {
  const scope = currentSyncScope();
  if (!scope) return false;
  try {
    const row = await scoped(scope, 'r', () => validMetadata('inventory', scope));
    return Boolean(row && !row.requiredRevision && BigInt(row.revision) >= BigInt(revision));
  } catch {
    return false;
  }
}

type Busy = 'preview' | 'confirm' | undefined;

export function StockImportPage() {
  const { onlineOperationsAvailable: online, browserOnline } = useConnectivity();
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<StockImportPreview>();
  const [result, setResult] = useState<StockImportResult>();
  const [unknown, setUnknown] = useState<ImportAttempt>();
  const [busy, setBusy] = useState<Busy>();
  const [error, setError] = useState('');
  const [issues, setIssues] = useState<ReturnType<typeof invalidWorkbook.parse>>();
  const [acknowledged, setAcknowledged] = useState(false);
  const [sync, setSync] = useState<'syncing' | 'current' | 'failed'>();
  const [history, setHistory] = useState(false);
  usePwaUpdateGuard(Boolean(file || preview || busy || unknown || sync === 'syncing'));
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const processing = useRef(false);
  const previewRequest = useRef<AbortController>(null);
  useEffect(() => () => previewRequest.current?.abort(), []);
  const unresolved = Boolean(unknown || busy === 'confirm');
  const blocker = useBlocker(({ nextLocation }) => unresolved && Boolean(useAuth.getState().user) && nextLocation.pathname !== '/login');
  useEffect(() => { if (blocker.state === 'blocked') blocker.reset(); }, [blocker]);
  useBeforeUnload((event) => { if (unresolved) { event.preventDefault(); event.returnValue = ''; } });

  function choose(next?: File) {
    if (processing.current || unknown) return;
    setPreview(undefined);
    setIssues(undefined);
    setAcknowledged(false);
    setResult(undefined);
    setSync(undefined);
    const problem = next && (!/\.(xls|xlsx)$/i.test(next.name)
      ? 'Choose an .xls or .xlsx workbook.'
      : next.size === 0 ? 'The selected workbook is empty.'
      : next.size > maxImportBytes ? `The workbook exceeds the ${maxImportBytes.toLocaleString('en-IN')} byte upload limit.` : '');
    setError(problem || '');
    setFile(problem ? undefined : next);
    if (input.current) input.current.value = '';
  }

  function showFailure(failure: unknown, fallback: string) {
    const apiError = failure instanceof ApiError ? failure : undefined;
    const validation = invalidWorkbook.safeParse(apiError?.data);
    if (validation.success) setIssues(validation.data);
    setError(apiError?.status === 413 ? 'The workbook exceeds the server upload limit.' :
      apiError?.status && apiError.status < 500 ? apiError.message : fallback);
    return apiError;
  }

  async function requestPreview() {
    if (!file || !online || !navigator.onLine || processing.current || unknown) return;
    processing.current = true;
    setBusy('preview');
    setPreview(undefined);
    setAcknowledged(false);
    setError('');
    setIssues(undefined);
    const controller = new AbortController();
    previewRequest.current = controller;
    try {
      setPreview(await previewImport(file, controller.signal));
    } catch (failure) {
      if (!controller.signal.aborted) showFailure(failure, 'Could not preview the workbook. Check the connection and try again.');
    } finally {
      processing.current = false;
      previewRequest.current = null;
      setBusy(undefined);
    }
  }

  async function syncInventory(saved: StockImportResult, retry = false) {
    setSync('syncing');
    if (retry) await refreshCaches();
    else await applyImportResult(saved);
    setSync(await cacheContainsRevision(saved.inventoryRevision) ? 'current' : 'failed');
  }

  async function send(attempt: ImportAttempt) {
    if (!online || !navigator.onLine || processing.current) return;
    processing.current = true;
    setBusy('confirm');
    setError('');
    setIssues(undefined);
    try {
      const saved = await confirmImport(attempt);
      setUnknown(undefined);
      setResult(saved);
      setFile(undefined);
      setPreview(undefined);
      setAcknowledged(false);
      void queryClient.invalidateQueries({ queryKey: stockImportsKey });
      void syncInventory(saved);
    } catch (failure) {
      const apiError = failure instanceof ApiError ? failure : undefined;
      if (!apiError || ['TIMEOUT', 'NETWORK_ERROR', 'REQUEST_FAILED'].includes(apiError.code)
          || (apiError.status ?? 0) >= 500 || (unknown && [401, 403, 429].includes(apiError.status ?? 0))) {
        setUnknown(attempt);
        return;
      }
      setUnknown(undefined);
      showFailure(failure, 'Could not confirm the import.');
      if (['STALE_INVENTORY_REVISION', 'CHECKSUM_MISMATCH', 'INVALID_WORKBOOK', 'IMPORT_REQUEST_CONFLICT'].includes(apiError.code)) {
        setPreview(undefined);
        setAcknowledged(false);
        if (apiError.code === 'STALE_INVENTORY_REVISION') setError('Inventory changed after preview. Preview this workbook again before confirming.');
      }
    } finally {
      processing.current = false;
      setBusy(undefined);
    }
  }

  const fileLocked = Boolean(busy || unknown || sync === 'syncing');
  function submit() {
    if (!file || !preview || !acknowledged || !online || fileLocked) return;
    dialog.current?.close();
    void send({ file, preview, requestId: crypto.randomUUID() });
  }

  return <PageContainer><div className="import-page">
    <PageHeader title="Stock import" />
    {!online && <p className="import-note" role="status">Stock import requires a live API connection.</p>}
    <div className="import-layout">
      <section className="import-panel" aria-label="Select workbook">
        <div className="import-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault();
          if (!fileLocked) choose(event.dataTransfer.files[0]);
        }}>
          <CloudUpload size={44} aria-hidden="true" />
          <strong>Drag and drop the PharmaCare stock export</strong>
          <input ref={input} className="sr-only" type="file" accept=".xls,.xlsx" aria-label="Excel workbook"
            disabled={fileLocked} onChange={(event) => choose(event.currentTarget.files?.[0])} />
          <Button className="import-primary" onClick={() => input.current?.click()} disabled={fileLocked}>Choose file</Button>
          <small>Excel .xls or .xlsx · Up to {maxImportBytes.toLocaleString('en-IN')} bytes</small>
        </div>
        {file && <div className="import-selected"><FileSpreadsheet aria-hidden="true" size={20} />
          <div><strong>{file.name}</strong><p>{file.size.toLocaleString('en-IN')} bytes</p></div>
          <Button onClick={() => choose()} disabled={fileLocked}>Remove workbook</Button>
        </div>}
        <div className="import-actions">
          <Button onClick={() => void requestPreview()} disabled={!file || !online || fileLocked}>
            {busy === 'preview' ? 'Validating workbook…' : 'Preview workbook'}
          </Button>
          {preview && <Button className="import-primary" disabled={!online || fileLocked} onClick={() => {
            setAcknowledged(false);
            dialog.current?.showModal();
          }}>Review and confirm</Button>}
        </div>
        {busy === 'confirm' && <p role="status">Applying inventory import…</p>}
        {error && <p className="import-note" role="alert">{error}</p>}
        {issues && <>
          <WorkbookIssues title="Workbook validation errors" items={issues.validationErrors} total={issues.validationErrorCount} />
          <WorkbookIssues title="Review warnings" items={issues.warnings} />
        </>}
        {unknown && <div className="import-note" role="status">
          <p>The import outcome is unknown. Retry this same confirmation before starting another import.</p>
          <Button disabled={!online || Boolean(busy)} onClick={() => void send(unknown)}>Retry original confirmation</Button>
        </div>}
      </section>
      <aside className="import-panel">
        <h2>Import guide</h2>
        <ol><li>Export the complete ProductLedger workbook from PharmaCare.</li>
          <li>Preview the workbook and review stock, MRP and deactivations.</li>
          <li>Reconcile pending orders in PharmaCare before confirming.</li></ol>
      </aside>
    </div>
    {preview && <ImportPreview preview={preview} />}
    {result && <section className="import-panel" aria-labelledby="import-result-title">
      <h2 id="import-result-title">Import applied</h2>
      <p>{result.fileName} · {importDate.format(new Date(result.importedAt))}</p>
      <p>Import ID {result.id} · Inventory revision {result.inventoryRevision}</p>
      <ImportResultCounts result={result} />
      {sync === 'syncing' && <p role="status">Synchronizing inventory cache…</p>}
      {sync === 'current' && <p role="status">Inventory cache is up to date.</p>}
      {sync === 'failed' && <div className="import-note" role="status">
        <p>The import succeeded. The local inventory cache could not be updated.</p>
        <Button disabled={!browserOnline} onClick={() => void syncInventory(result, true)}>Retry inventory sync</Button>
      </div>}
    </section>}
    <Button className="import-history-trigger" aria-expanded={history} onClick={() => setHistory(!history)}>
      {history ? 'Hide import history' : 'View import history'}
    </Button>
    {history && <ImportHistory />}
    <dialog ref={dialog} className="confirmation-dialog import-dialog" aria-labelledby="confirm-import-title">
      <h2 id="confirm-import-title">Confirm stock replacement</h2>
      {file && preview && <>
        <p><strong>{file.name}</strong></p>
        <PreviewTotals preview={preview} />
        <p>Deactivate {preview.missingCompanies.count} companies and {preview.missingProducts.count} products.</p>
        <p className="import-note">Imported closing stock replaces current application stock. Reconcile pending orders and stock in PharmaCare before continuing.</p>
        <label className="import-acknowledge"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
          I confirm this is a complete export and pending orders and PharmaCare stock have been reconciled.</label>
        <div className="dialog-actions">
          <Button onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button className="import-primary" onClick={submit} disabled={!acknowledged || !online || fileLocked}>Confirm stock import</Button>
        </div>
      </>}
    </dialog>
  </div></PageContainer>;
}

