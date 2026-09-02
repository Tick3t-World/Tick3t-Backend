/**
 * Small authenticated API client shared by the Vouch web and Capacitor builds.
 *
 * The backend URL is configured with VITE_API_URL for the web build. The
 * EXPO_PUBLIC_API_URL alias is also accepted so the same integration package
 * can be reused by the Expo client.
 */

const env = import.meta.env as Record<string, string | undefined>;
const BASE_URL = (env.VITE_API_URL || env.EXPO_PUBLIC_API_URL || "http://localhost:3000").replace(/\/+$/, "");

const ACCESS_TOKEN_KEY = "vouch_access_token";
const REFRESH_TOKEN_KEY = "vouch_refresh_token";

export const tokenStore = {
  async getAccessToken(): Promise<string | null> {
    return localStorage.getItem(ACCESS_TOKEN_KEY);
  },
  async getRefreshToken(): Promise<string | null> {
    return localStorage.getItem(REFRESH_TOKEN_KEY);
  },
  async setTokens(access: string, refresh: string): Promise<void> {
    localStorage.setItem(ACCESS_TOKEN_KEY, access);
    localStorage.setItem(REFRESH_TOKEN_KEY, refresh);
  },
  async clearTokens(): Promise<void> {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  },
};

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

let refreshPromise: Promise<string> | null = null;

export async function refreshAccessToken(): Promise<string> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    const refreshToken = await tokenStore.getRefreshToken();
    if (!refreshToken) {
      throw new ApiError(401, "NO_REFRESH_TOKEN", "Not authenticated");
    }

    const response = await fetch(`${BASE_URL}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });

    if (!response.ok) {
      await tokenStore.clearTokens();
      throw new ApiError(401, "REFRESH_FAILED", "Session expired — please sign in again");
    }

    const data = await response.json();
    await tokenStore.setTokens(data.accessToken, data.refreshToken);
    return data.accessToken as string;
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

function tokenExpiresSoon(token: string): boolean {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp !== "number" || payload.exp * 1000 <= Date.now() + 30_000;
  } catch {
    return true;
  }
}

export async function getValidAccessToken(): Promise<string> {
  const token = await tokenStore.getAccessToken();
  if (token && !tokenExpiresSoon(token)) return token;
  return refreshAccessToken();
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  auth?: boolean;
};

async function request<T>(path: string, { method = "GET", body, auth = true }: RequestOptions = {}): Promise<T> {
  const send = async (accessToken?: string) =>
    fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  let accessToken = auth ? (await tokenStore.getAccessToken()) ?? undefined : undefined;
  let response = await send(accessToken);

  if (response.status === 401 && auth) {
    try {
      accessToken = await refreshAccessToken();
      response = await send(accessToken);
    } catch {
      throw new ApiError(401, "SESSION_EXPIRED", "Please sign in again");
    }
  }

  if (!response.ok) {
    let message = `Request failed: ${response.status}`;
    try {
      const error = await response.json();
      message = error.message ?? error.error ?? message;
    } catch {
      // Keep the status message when the server did not return JSON.
    }
    throw new ApiError(response.status, "API_ERROR", message);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const apiClient = {
  get: <T>(path: string, options?: Omit<RequestOptions, "method" | "body">) =>
    request<T>(path, { ...options, method: "GET" }),
  post: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, "method" | "body">) =>
    request<T>(path, { ...options, method: "POST", body }),
  patch: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, "method" | "body">) =>
    request<T>(path, { ...options, method: "PATCH", body }),
  delete: <T>(path: string, options?: Omit<RequestOptions, "method" | "body">) =>
    request<T>(path, { ...options, method: "DELETE" }),
};

export { BASE_URL };