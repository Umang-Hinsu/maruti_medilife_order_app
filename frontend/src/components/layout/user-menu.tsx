import { useState } from 'react';
import { UserRound } from 'lucide-react';
import { useLogout } from '@/features/auth/use-logout';
import { useAuth } from '@/stores/auth';
import { Button } from '@/components/ui/button';
import { promptPwaInstall, usePwaInstall } from '@/lib/pwa/install';
import { showPwaUpdate, usePwaUpdate } from '@/lib/pwa/update';

export function UserMenu() {
  const username = useAuth((state) => state.user?.username);
  const { signOut, signingOut } = useLogout();
  const { installed, promptReady } = usePwaInstall();
  const [installHelp, setInstallHelp] = useState(false);
  const updateWaiting = usePwaUpdate((state) => state.waiting);

  async function installApp() {
    if (await promptPwaInstall() !== 'accepted') setInstallHelp(true);
  }

  return (
    <>
      <Button popoverTarget="account-panel" className="account-trigger" aria-label="Account">
        <UserRound size={20} aria-hidden="true" />
        <span>{username}</span>
      </Button>
      <div id="account-panel" popover="auto" className="shell-popover account-panel">
        <p>{username}</p>
        {import.meta.env.PROD && !installed && <>
          <Button onClick={() => void installApp()} aria-expanded={installHelp}>
            {promptReady || !installHelp ? 'Install App' : 'Installation instructions'}
          </Button>
          {installHelp && <ul className="pwa-install-help">
            <li><strong>Android Chrome</strong> · Menu → Install app or Add to Home screen</li>
            <li><strong>iPhone or iPad Safari</strong> · Share → Add to Home Screen. Turn on Open as Web App if shown.</li>
            <li><strong>Desktop Chrome or Edge</strong> · Use the address bar install icon or the browser’s Apps or install menu.</li>
          </ul>}
        </>}
        {updateWaiting && <Button onClick={(event) => {
          event.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
          showPwaUpdate(true);
        }}>App update</Button>}
        <Button onClick={() => void signOut()} disabled={signingOut}>Sign out</Button>
      </div>
    </>
  );
}
