import axios from 'axios';
import { apiBaseUrl } from './config';
import { ApiError, normalizeApiError } from './error';
import { useConnectivityStore } from '@/stores/connectivity';
import type { AccessSession, ApiResponse } from '@/types/api';

const options = { baseURL: apiBaseUrl, timeout: 15_000, allowAbsoluteUrls: false };
export const api = axios.create(options);
export const cookieApi = axios.create({
  ...options,
  withCredentials: true,
  headers: { 'X-CSRF-Protection': '1' },
});

export const sessionInvalidEvent = 'maruti:session-invalid';

let token: string | undefined;
let sessionGeneration = 0;
let refreshInFlight: Promise<string> | undefined;

export function setAccessToken(value: string) {
  clearAccessToken();
  token = value;
}

export function clearAccessToken() {
  sessionGeneration += 1;
  token = undefined;
  refreshInFlight = undefined;
}

export async function withSessionLock<T>(action: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request('maruti-medilife-session', action) : action();
}

export function refreshAccessToken(): Promise<string> {
  if (refreshInFlight) return refreshInFlight;
  const generation = sessionGeneration;
  const checkSession = () => {
    if (generation !== sessionGeneration) throw new ApiError('Session changed.', 'SESSION_CHANGED');
  };
  const request = withSessionLock(async () => {
    checkSession();
    const response = await cookieApi.post<ApiResponse<AccessSession>>('/auth/refresh').catch((error: unknown) => {
      if (generation === sessionGeneration && error instanceof ApiError && error.status === 401) {
        window.dispatchEvent(new Event(sessionInvalidEvent));
      }
      throw error;
    });
    checkSession();
    token = response.data.data.accessToken;
    return token;
  }).finally(() => {
    if (refreshInFlight === request) refreshInFlight = undefined;
  });
  refreshInFlight = request;
  return request;
}

for (const client of [api, cookieApi]) {
  client.interceptors.response.use((response) => {
    useConnectivityStore.setState({ apiReachable: true });
    return response;
  }, (error: unknown) => {
    const normalized = normalizeApiError(error);
    if (normalized.status) useConnectivityStore.setState({ apiReachable: true });
    if (normalized.code === 'NETWORK_ERROR' || normalized.code === 'TIMEOUT') {
      useConnectivityStore.setState({ apiReachable: false });
    }
    return Promise.reject(error);
  });
}
cookieApi.interceptors.response.use(undefined, (error: unknown) => Promise.reject(normalizeApiError(error)));

api.interceptors.request.use((config) => {
  const authenticatedConfig: typeof config & RetryMarker = config;
  if (authenticatedConfig.authReadRetried && authenticatedConfig.authGeneration !== sessionGeneration) {
    throw new ApiError('Session changed.', 'SESSION_CHANGED');
  }
  if (token) {
    authenticatedConfig.authGeneration = sessionGeneration;
    config.headers.set('Authorization', `Bearer ${token}`);
  }
  const readOnly = ['get', 'head', 'options'].includes(config.method ?? 'get');
  const orderPath = /^\/?orders(?:[/?]|$)/.test(config.url ?? '');
  const { browserOnline, apiReachable } = useConnectivityStore.getState();
  if (!readOnly && orderPath && (!browserOnline || apiReachable === false)) {
    throw new ApiError('Order changes require a live API connection.', 'OFFLINE');
  }
  return config;
});

type RetryMarker = { authReadRetried?: boolean; authGeneration?: number };
api.interceptors.response.use((response) => {
  const { authGeneration }: RetryMarker = response.config as typeof response.config & RetryMarker;
  if (authGeneration !== undefined && authGeneration !== sessionGeneration) {
    throw new ApiError('Session changed.', 'SESSION_CHANGED');
  }
  return response;
});
api.interceptors.response.use(undefined, async (error: unknown) => {
  if (!axios.isAxiosError(error)) throw normalizeApiError(error);
  const config = error.config as (typeof error.config & RetryMarker);
  const authorization = config?.headers.get('Authorization');
  if (error.response?.status !== 401 || !config || !authorization || !token
      || config.authGeneration !== sessionGeneration || config.signal?.aborted) {
    throw normalizeApiError(error);
  }
  if (!['get', 'head'].includes(config.method ?? '')) {
    // Refresh for the user's next attempt. Never replay the write.
    if (authorization === `Bearer ${token}`) await refreshAccessToken();
    throw normalizeApiError(error);
  }
  if (config.authReadRetried) {
    if (authorization === `Bearer ${token}`) window.dispatchEvent(new Event(sessionInvalidEvent));
    throw normalizeApiError(error);
  }

  const accessToken = authorization === `Bearer ${token}` ? await refreshAccessToken() : token;
  config.headers.set('Authorization', `Bearer ${accessToken}`);
  config.authReadRetried = true;
  return api.request(config);
});
