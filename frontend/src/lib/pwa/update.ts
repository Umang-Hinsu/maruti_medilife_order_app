import { useLayoutEffect } from 'react';
import { create } from 'zustand';

interface UpdateState {
  waiting: boolean;
  visible: boolean;
  blocked: boolean;
  applying: boolean;
  message: string;
}

export const usePwaUpdate = create<UpdateState>(() => ({
  waiting: false, visible: false, blocked: false, applying: false, message: '',
}));

export function usePwaUpdateGuard(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    const guard = Symbol();
    guards.add(guard);
    usePwaUpdate.setState({ blocked: true });
    return () => {
      guards.delete(guard);
      if (!guards.size) usePwaUpdate.setState({ blocked: false });
    };
  }, [active]);
}

const guards = new Set<symbol>();
let waiting: ServiceWorker | undefined;

export function showPwaUpdate(visible: boolean) {
  usePwaUpdate.setState({ visible, message: '' });
}

export async function registerPwa() {
  if (!import.meta.env.PROD || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  const serviceWorkers = navigator.serviceWorker;
  try {
    const registration = await serviceWorkers.register('/sw.js', { updateViaCache: 'none' });
    const checkWaiting = () => {
      const worker = registration.waiting;
      if (!serviceWorkers.controller || !worker || waiting === worker) return;
      waiting = worker;
      usePwaUpdate.setState({ waiting: true, visible: true, message: '' });
      worker.addEventListener('statechange', () => {
        if (waiting !== worker || !['activating', 'activated', 'redundant'].includes(worker.state)) return;
        waiting = undefined;
        usePwaUpdate.setState({ waiting: false });
      });
    };
    const watchInstall = () => registration.installing?.addEventListener('statechange', checkWaiting);
    registration.addEventListener('updatefound', watchInstall);
    watchInstall();
    checkWaiting();

    let lastCheck = Date.now();
    const checkVersion = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 60_000) return;
      lastCheck = Date.now();
      void registration.update().catch(() => {});
    };
    document.addEventListener('visibilitychange', checkVersion);
    window.addEventListener('online', checkVersion);
  } catch (error) {
    console.warn('Could not register the Maruti Medilife service worker.', error);
  }
}

export function applyPwaUpdate() {
  const worker = waiting;
  if (!worker || guards.size || usePwaUpdate.getState().applying) return;

  usePwaUpdate.setState({ applying: true, message: '' });
  const serviceWorkers = navigator.serviceWorker;
  const channel = new MessageChannel();
  const finish = (message: string) => {
    clearTimeout(timeout);
    channel.port1.close();
    serviceWorkers.removeEventListener('controllerchange', reload);
    usePwaUpdate.setState({ applying: false, message });
  };
  const reload = () => {
    if (serviceWorkers.controller !== worker) return;
    finish('');
    window.location.reload();
  };
  const failure = 'The update could not be applied. Try again or reopen the app later.';
  const timeout = window.setTimeout(() => finish(failure), 15_000);
  serviceWorkers.addEventListener('controllerchange', reload);
  channel.port1.onmessage = ({ data }) => finish(data === 'other-windows'
    ? 'Close other Maruti Medilife tabs or windows, then try again.'
    : failure);
  try {
    worker.postMessage({ type: 'MARUTI_ACTIVATE_UPDATE' }, [channel.port2]);
  } catch {
    finish(failure);
  }
}
