import { create } from 'zustand';

type InstallChoice = { outcome: 'accepted' | 'dismissed' };
interface InstallPrompt extends Event {
  prompt(): Promise<InstallChoice | void>;
  userChoice?: Promise<InstallChoice>;
}

const displayMode = window.matchMedia('(display-mode: standalone)');
const isStandalone = () => displayMode.matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

export const usePwaInstall = create<{ installed: boolean; promptReady: boolean }>(() => ({
  installed: isStandalone(),
  promptReady: false,
}));

export function watchPwaInstallation() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    if (promptUsed || usePwaInstall.getState().installed) return;
    deferred = event as InstallPrompt;
    usePwaInstall.setState({ promptReady: true });
  });
  window.addEventListener('appinstalled', () => {
    deferred = undefined;
    usePwaInstall.setState({ installed: true, promptReady: false });
  });
  displayMode.addEventListener('change', () => {
    if (isStandalone()) usePwaInstall.setState({ installed: true, promptReady: false });
  });
}

let deferred: InstallPrompt | undefined;
let promptUsed = false;

export async function promptPwaInstall() {
  const event = deferred;
  if (!event) return 'manual';
  deferred = undefined;
  promptUsed = true;
  usePwaInstall.setState({ promptReady: false });
  try {
    const choice = await event.prompt() ?? await event.userChoice;
    const outcome = choice?.outcome ?? 'manual';
    if (outcome === 'accepted') usePwaInstall.setState({ installed: true });
    return outcome;
  } catch {
    return 'manual';
  }
}
