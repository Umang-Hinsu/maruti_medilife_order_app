import { useState } from 'react';
import { usePwaUpdateGuard } from '@/lib/pwa/update';
import { logout } from './session';

export function useLogout() {
  const [signingOut, setSigningOut] = useState(false);
  usePwaUpdateGuard(signingOut);
  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logout();
    } finally {
      setSigningOut(false);
    }
  }
  return { signOut, signingOut };
}

