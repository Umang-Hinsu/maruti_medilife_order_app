import { queryClient } from '@/app/providers/query-client';
import {
  api, clearAccessToken, cookieApi, refreshAccessToken, setAccessToken, withSessionLock, sessionInvalidEvent,
} from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { clearCatalogCache } from '@/lib/db/cache';
import { clearProductImageCaches } from '@/lib/pwa/image-cache';
import { stopCacheSync } from '@/lib/sync/service';
import { useAuth } from '@/stores/auth';
import type { ApiResponse, LoginSession, User } from '@/types/api';
import type { LoginCredentials } from './validation';

const logoutKey = 'maruti-medilife:logout';
const loginKey = 'maruti-medilife:login';
let logoutMarker: string | null = null;
let generation = 0;
let restoreInFlight: Promise<void> | undefined;
let cacheReset: Promise<void> = Promise.resolve();

function readLogoutMarker() {
  try { return localStorage.getItem(logoutKey) ?? logoutMarker; } catch { return logoutMarker; }
}

function writeLogoutMarker(marker: string | null) {
  logoutMarker = marker;
  try {
    if (marker) localStorage.setItem(logoutKey, marker);
    else localStorage.removeItem(logoutKey);
  } catch {
    // The current tab still suppresses automatic restore if storage is unavailable.
  }
}

function clearSession(notice?: string, clearCache = true) {
  const scope = stopCacheSync();
  generation += 1;
  restoreInFlight = undefined;
  clearAccessToken();
  useAuth.setState({ status: 'anonymous', user: null, notice });
  queryClient.clear();
  if (!clearCache) return cacheReset.catch(() => undefined);
  cacheReset = cacheReset.catch(() => undefined).then(async () => {
    await Promise.all([clearCatalogCache(scope), clearProductImageCaches()]);
  });
  return cacheReset;
}

function reportCleanupError() {
  useAuth.setState({ notice: 'Local cached data could not be cleared.' });
}

export function restoreSession() {
  if (restoreInFlight) return restoreInFlight;
  if (readLogoutMarker()) {
    return clearSession(useAuth.getState().notice ?? 'You are signed out on this device.').catch(reportCleanupError);
  }
  const currentGeneration = generation;
  useAuth.setState({ status: 'loading', user: null, notice: undefined });
  const request = (async () => {
    try {
      await refreshAccessToken();
      const response = await api.get<ApiResponse<User>>('/auth/me');
      if (currentGeneration === generation) useAuth.setState({ status: 'authenticated', user: response.data.data });
    } catch (error) {
      if (currentGeneration !== generation) return;
      if (error instanceof ApiError && error.status === 401) {
        await clearSession().catch(reportCleanupError);
      } else {
        clearAccessToken();
        useAuth.setState({ status: 'unavailable', user: null });
      }
    }
  })().finally(() => {
    if (restoreInFlight === request) restoreInFlight = undefined;
  });
  restoreInFlight = request;
  return request;
}

export function watchSessionLogout() {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== loginKey && event.key !== logoutKey) return;
    // Ignore delayed notifications superseded by a later transition.
    try {
      if (localStorage.getItem(event.key) !== event.newValue) return;
    } catch {
      // Apply the event if storage cannot be read.
    }
    if (event.key === loginKey && event.newValue) {
      void clearSession('A new session started in another tab.', false);
      return;
    }
    if (event.key !== logoutKey) return;
    logoutMarker = event.newValue;
    if (event.newValue) void clearSession('Signed out in another tab.').catch(reportCleanupError);
  };
  const onInvalidSession = () => {
    if (useAuth.getState().status === 'authenticated') {
      void clearSession('Your session expired. Sign in again.').catch(reportCleanupError);
    }
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(sessionInvalidEvent, onInvalidSession);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(sessionInvalidEvent, onInvalidSession);
  };
}

export async function login(credentials: LoginCredentials) {
  const clearing = clearSession(undefined, false);
  const currentGeneration = generation;
  const marker = readLogoutMarker();
  await clearing.catch(() => { throw new ApiError('Could not clear the previous session.', 'CACHE_CLEAR_FAILED'); });
  await withSessionLock(async () => {
    const checkSession = () => {
      if (currentGeneration !== generation || marker !== readLogoutMarker()) {
        throw new ApiError('Session changed. Please try again.', 'SESSION_CHANGED');
      }
    };
    checkSession();
    const response = await cookieApi.post<ApiResponse<LoginSession>>('/auth/login', credentials);
    checkSession();
    setAccessToken(response.data.data.accessToken);
    writeLogoutMarker(null);
    try { localStorage.setItem(loginKey, crypto.randomUUID()); } catch { /* IndexedDB ownership still guards reads. */ }
    useAuth.setState({ status: 'authenticated', user: response.data.data.user, notice: undefined });
  });
}

export async function logout() {
  writeLogoutMarker(crypto.randomUUID());
  const clearing = clearSession('Signing out…');
  const revoking = withSessionLock(() => cookieApi.post('/auth/logout'));
  const [cache, server] = await Promise.allSettled([clearing, revoking]);
  if (useAuth.getState().status !== 'anonymous') return;
  const serverNotice = server.status === 'rejected'
    ? 'Signed out on this device. Server sign-out could not be confirmed.'
    : 'You are signed out.';
  useAuth.setState({ notice: cache.status === 'rejected' ? serverNotice + ' Local cached data could not be cleared.' : serverNotice });
}
