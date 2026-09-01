/**
 * Tick3t API base client — shared across all three client apps.
 *
 * Drop this file into each client repo (e.g. lib/api-base.ts) and configure
 * EXPO_PUBLIC_API_URL (mobile) or VITE_API_URL (web) to the backend origin.
 *
 * Usage:
 *   import { apiClient } from '@/lib/api-base';
 *   const events = await apiClient.get<EventsResponse>('/events');
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
// NOTE: For the web (digital-event-key-74), replace the AsyncStorage import above with:
//   const AsyncStorage = { getItem: (k: string) => Promise.resolve(localStorage.getItem(k)),
//                         setItem: (k: string, v: string) => { localStorage.setItem(k, v); return Promise.resolve(); },
//                         removeItem: (k: string) => { localStorage.removeItem(k); return Promise.resolve(); } };

const BASE_URL =
  (typeof process !== 'undefined' && process.env.EXPO_PUBLIC_API_URL) ||
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_URL) ||
  'http://localhost:3000';

const ACCESS_TOKEN_KEY = 'tick3t_access_token';
const REFRESH_TOKEN_KEY = 'tick3t_refresh_token';

// ─── Token storage ────────────────────────────────────────────────────────────

export const tokenStore = {
  async getAccessToken(): Promise<string | null> {
    return AsyncStorage.getItem(ACCESS_TOKEN_KEY);
  },
  async getRefreshToken(): Promise<string | null> {
    return AsyncStorage.getItem(REFRESH_TOKEN_KEY);
  },
  async setTokens(access: string, refresh: string): Promise<void> {
    await Promise.all([
      AsyncStorage.setItem(ACCESS_TOKEN_KEY, access),
      AsyncStorage.setItem(REFRESH_TOKEN_KEY, refresh),
    ]);
  },
  async clearTokens(): Promise<void> {
    await Promise.all([
      AsyncStorage.removeItem(ACCESS_TOKEN_KEY),
      AsyncStorage.removeItem(REFRESH_TOKEN_KEY),
    ]);
  },
};

// ─── HTTP client ──────────────────────────────────────────────────────────────

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  auth?: boolean; // default true
};

class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let _refreshPromise: Promise<string> | null = null;

export async function refreshAccessToken(): Promise<string> {
  if (_refreshPromise) return _refreshPromise;
  _refreshPromise = (async () => {
    const refreshToken = await tokenStore.getRefreshToken();
    if (!refreshToken) throw new ApiError(401, 'NO_REFRESH_TOKEN', 'Not authenticated');
    const res = await fetch(`${BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) {
      await tokenStore.clearTokens();
      throw new ApiError(401, 'REFRESH_FAILED', 'Session expired — please sign in again');
    }
    const data = await res.json();
    await tokenStore.setTokens(data.accessToken, data.refreshToken);
    return data.accessToken as string;
  })().finally(() => {
    _refreshPromise = null;
  });
  return _refreshPromise;
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, headers = {}, auth = true } = opts;

  const buildHeaders = async (): Promise<Record<string, string>> => {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      ...headers,
    };
    if (auth) {
      const token = await tokenStore.getAccessToken();
      if (token) h['Authorization'] = `Bearer ${token}`;
    }
    return h;
  };

  const fetchWithHeaders = async (token?: string) =>
    fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body != null ? JSON.stringify(body) : undefined,
    });

  let accessToken = auth ? (await tokenStore.getAccessToken()) ?? undefined : undefined;
  let res = await fetchWithHeaders(accessToken);

  if (res.status === 401 && auth) {
    try {
      accessToken = await refreshAccessToken();
      res = await fetchWithHeaders(accessToken);
    } catch {
      throw new ApiError(401, 'SESSION_EXPIRED', 'Please sign in again');
    }
  }

  if (!res.ok) {
    let message = `Request failed: ${res.status}`;
    try {
      const err = await res.json();
      message = err.message ?? err.error ?? message;
    } catch {}
    throw new ApiError(res.status, 'API_ERROR', message);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const apiClient = {
  get: <T>(path: string, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'GET' }),
  post: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'PATCH', body }),
  delete: <T>(path: string, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'DELETE' }),
};

export { ApiError };
