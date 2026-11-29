import { Button } from '@/components/ui/button';
import { applyPwaUpdate, showPwaUpdate, usePwaUpdate } from '@/lib/pwa/update';

export function PwaUpdateNotice() {
  const { visible, waiting, blocked, applying, message } = usePwaUpdate();
  if (!visible || (!waiting && !applying && !message)) return null;
  return (
    <section className="pwa-update" aria-label="Application update">
      <div role="status">
        <strong>A new version of Maruti Medilife is available.</strong>
        {applying && <p>Updating the app…</p>}
        {blocked && <p>Finish or resolve your current work before updating.</p>}
        {message && <p>{message}</p>}
      </div>
      <div className="pwa-update-actions">
        <Button disabled={!waiting || blocked || applying} onClick={applyPwaUpdate}>Update Now</Button>
        <Button disabled={applying} onClick={() => showPwaUpdate(false)}>Later</Button>
      </div>
    </section>
  );
}
