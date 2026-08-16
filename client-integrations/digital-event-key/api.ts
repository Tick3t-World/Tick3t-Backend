/**
 * digital-event-key-74 — API service layer
 *
 * Drop into: src/lib/api.ts
 *
 * Web-only version: uses localStorage instead of AsyncStorage.
 * Replace VITE_API_URL in your .env with the backend URL.
 */

const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

const ACCESS_TOKEN_KEY = 'tick3t_access_token';
const REFRESH_TOKEN_KEY = 'tick3t_refresh_token';

// ─── Token storage ────────────────────────────────────────────────────────────

export const tokenStore = {
  getAccessToken: () => localStorage.getItem(ACCESS_TOKEN_KEY),
  getRefreshToken: () => localStorage.getItem(REFRESH_TOKEN_KEY),
  setTokens: (access: string, refresh: string) => {
    localStorage.setItem(ACCESS_TOKEN_KEY, access);
    localStorage.setItem(REFRESH_TOKEN_KEY, refresh);
  },
  clearTokens: () => {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  },
};

// ─── HTTP client ──────────────────────────────────────────────────────────────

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

async function refreshAccessToken(): Promise<string> {
  if (_refreshPromise) return _refreshPromise;
  _refreshPromise = (async () => {
    const refreshToken = tokenStore.getRefreshToken();
    if (!refreshToken) throw new ApiError(401, 'NO_REFRESH_TOKEN', 'Not authenticated');
    const res = await fetch(`${BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (!res.ok) {
      tokenStore.clearTokens();
      throw new ApiError(401, 'REFRESH_FAILED', 'Session expired');
    }
    const data = await res.json();
    tokenStore.setTokens(data.accessToken, data.refreshToken);
    return data.accessToken as string;
  })().finally(() => { _refreshPromise = null; });
  return _refreshPromise;
}

type Opts = {
  method?: string;
  body?: unknown;
  auth?: boolean;
};

async function request<T>(path: string, opts: Opts = {}): Promise<T> {
  const { method = 'GET', body, auth = true } = opts;

  const buildFetch = (token?: string | null) =>
    fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body != null ? JSON.stringify(body) : undefined,
    });

  let token = auth ? tokenStore.getAccessToken() : null;
  let res = await buildFetch(token);

  if (res.status === 401 && auth) {
    try {
      token = await refreshAccessToken();
      res = await buildFetch(token);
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
  return res.json();
}

const api = {
  get: <T>(path: string, opts?: Omit<Opts, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'GET' }),
  post: <T>(path: string, body?: unknown, opts?: Omit<Opts, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, opts?: Omit<Opts, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, opts?: Omit<Opts, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'PATCH', body }),
  delete: <T>(path: string, opts?: Omit<Opts, 'method' | 'body'>) =>
    request<T>(path, { ...opts, method: 'DELETE' }),
};

export { ApiError };

// ─── Auth ─────────────────────────────────────────────────────────────────────

export interface User {
  id: string;
  email: string;
  role: 'user' | 'organizer' | 'admin';
  profile: { displayName: string; avatarUrl: string | null } | null;
  organizerProfile?: {
    businessName: string;
    businessLogoUrl: string | null;
    isVerified: boolean;
  } | null;
}

export interface AuthResponse { user: User; accessToken: string; refreshToken: string }

export const auth = {
  async login(email: string, password: string): Promise<AuthResponse> {
    const res = await api.post<AuthResponse>('/auth/login', { email, password }, { auth: false });
    tokenStore.setTokens(res.accessToken, res.refreshToken);
    return res;
  },

  async register(params: {
    email: string;
    password: string;
    displayName: string;
    role?: 'user' | 'organizer';
    businessName?: string;
  }): Promise<AuthResponse> {
    const res = await api.post<AuthResponse>('/auth/register', params, { auth: false });
    tokenStore.setTokens(res.accessToken, res.refreshToken);
    return res;
  },

  /** Returns the Google OAuth redirect URL — navigate the browser to it */
  googleAuthUrl(): string {
    return `${BASE_URL}/auth/google`;
  },

  /** After Google redirect returns ?code=OTC, exchange it for tokens */
  async exchangeOtc(code: string): Promise<AuthResponse> {
    const res = await api.post<AuthResponse>('/auth/exchange', { code }, { auth: false });
    tokenStore.setTokens(res.accessToken, res.refreshToken);
    return res;
  },

  async logout(refreshToken: string): Promise<void> {
    await api.post<void>('/auth/logout', { refreshToken });
    tokenStore.clearTokens();
  },

  async getMe(): Promise<User> {
    return api.get<User>('/users/me');
  },

  async updateMe(params: { displayName?: string; avatarUrl?: string }): Promise<User> {
    return api.patch<User>('/users/me', params);
  },
};

// ─── Events ───────────────────────────────────────────────────────────────────

export interface TicketTier {
  id: string;
  name: string;
  description: string | null;
  tierType: string;
  price: number;
  currency: string;
  totalSupply: number;
  remainingSupply: number;
  perks: string[];
}

export interface Event {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  coverImageUrl: string | null;
  image: string | null;         // alias for coverImageUrl
  venueName: string | null;
  venueAddress: string | null;
  locationCity: string | null;
  locationCountry: string | null;
  startsAt: string;
  endsAt: string | null;
  date: string;                 // "August 15, 2026"
  time: string;                 // "9:00 PM"
  organizer: string | null;     // businessName
  organizerId: string;
  isVerifiedOrganizer: boolean;
  tiers: TicketTier[];
  totalCapacity: number;
  available: number;
  minPrice: number | null;
  status: string;
  featured: boolean;
}

export const events = {
  async list(params?: Record<string, string | number>): Promise<{ events: Event[]; pagination: unknown }> {
    const qs = params ? '?' + new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v != null)
        .map(([k, v]) => [k, String(v)])
    ).toString() : '';
    return api.get(`/events${qs}`);
  },

  async get(id: string): Promise<Event> {
    return api.get(`/events/${id}`);
  },

  async create(input: {
    title: string;
    description?: string;
    category?: string;
    coverImageUrl?: string;
    venueName?: string;
    venueAddress?: string;
    locationCity?: string;
    locationCountry?: string;
    startsAt: string;
    endsAt?: string;
    totalCapacity: number;
  }): Promise<Event> {
    return api.post('/events', input);
  },

  async update(id: string, input: Partial<Parameters<typeof events.create>[0]>): Promise<Event> {
    return api.put(`/events/${id}`, input);
  },

  async publish(id: string): Promise<Event> {
    return api.post(`/events/${id}/publish`);
  },

  async cancel(id: string): Promise<Event> {
    return api.post(`/events/${id}/cancel`);
  },

  async getAttendees(
    id: string,
    page = 1,
    limit = 50,
  ): Promise<{ attendees: unknown[]; pagination: unknown; checkedIn: number }> {
    return api.get(`/events/${id}/attendees?page=${page}&limit=${limit}`);
  },

  async getAnalytics(id: string): Promise<unknown> {
    return api.get(`/events/${id}/analytics`);
  },

  // ─── Ticket tiers ────────────────────────────────────────────────────────

  async getTiers(eventId: string): Promise<{ tiers: TicketTier[] }> {
    return api.get(`/events/${eventId}/tiers`);
  },

  async createTier(eventId: string, input: {
    name: string;
    description?: string;
    tierType?: string;
    price: number;
    currency?: string;
    totalSupply: number;
    perks?: string[];
    saleStartsAt?: string;
    saleEndsAt?: string;
  }): Promise<TicketTier> {
    return api.post(`/events/${eventId}/tiers`, input);
  },

  async updateTier(eventId: string, tierId: string, input: Partial<Parameters<typeof events.createTier>[1]>): Promise<TicketTier> {
    return api.put(`/events/${eventId}/tiers/${tierId}`, input);
  },

  async deleteTier(eventId: string, tierId: string): Promise<void> {
    return api.delete(`/events/${eventId}/tiers/${tierId}`);
  },
};

// ─── Organizer ────────────────────────────────────────────────────────────────

export const organizer = {
  async getProfile(): Promise<unknown> {
    return api.get('/organizers/me/profile');
  },

  async updateProfile(input: Partial<{
    businessName: string;
    businessLogoUrl: string;
    bio: string;
    website: string;
    socialLinks: Record<string, string>;
  }>): Promise<unknown> {
    return api.put('/organizers/me/profile', input);
  },

  async getAnalytics(period?: number): Promise<unknown> {
    return api.get(`/organizers/me/analytics${period ? `?period=${period}` : ''}`);
  },

  async getRevenue(): Promise<unknown> {
    return api.get('/organizers/me/revenue');
  },

  async requestPayout(params: {
    amount: number;
    recipientType: 'paynow_zw' | 'bank_zw' | 'ton';
    recipientDetails: Record<string, unknown>;
  }): Promise<unknown> {
    return api.post('/organizers/me/payouts/request', params);
  },
};

// ─── Marketplace ──────────────────────────────────────────────────────────────

export const marketplace = {
  async list(params?: Record<string, string | number>): Promise<unknown> {
    const qs = params ? '?' + new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v != null)
        .map(([k, v]) => [k, String(v)])
    ).toString() : '';
    return api.get(`/marketplace${qs}`);
  },

  async getListing(id: string): Promise<unknown> {
    return api.get(`/marketplace/${id}`);
  },

  async createListing(params: {
    ticketId: string;
    askingPrice: number;
    description?: string;
    expiresAt?: string;
  }): Promise<unknown> {
    return api.post('/marketplace/listings', params);
  },

  async buy(listingId: string, phone?: string): Promise<unknown> {
    return api.post(`/marketplace/${listingId}/buy`, { phone });
  },

  async makeOffer(listingId: string, params: { offerAmount: number; note?: string }): Promise<unknown> {
    return api.post(`/marketplace/${listingId}/offer`, params);
  },

  async acceptOffer(listingId: string, offerId: string): Promise<unknown> {
    return api.patch(`/marketplace/${listingId}/offers/${offerId}`, { action: 'accept' });
  },

  async rejectOffer(listingId: string, offerId: string): Promise<unknown> {
    return api.patch(`/marketplace/${listingId}/offers/${offerId}`, { action: 'reject' });
  },
};

// ─── Account / Payments ────────────────────────────────────────────────────────

export const account = {
  async getBalance(): Promise<unknown> {
    return api.get('/account/balance');
  },

  async getPayouts(page = 1): Promise<unknown> {
    return api.get(`/account/payouts?page=${page}`);
  },
};

export const payments = {
  async getStatus(paymentId: string): Promise<unknown> {
    return api.get(`/payments/${paymentId}/status`);
  },
};

// ─── Notifications ─────────────────────────────────────────────────────────────

export const notifications = {
  async list(page = 1): Promise<unknown> {
    return api.get(`/users/me/notifications?page=${page}`);
  },

  async markRead(id: string): Promise<unknown> {
    return api.patch(`/users/me/notifications/${id}/read`);
  },

  async markAllRead(): Promise<unknown> {
    return api.post('/users/me/notifications/read-all');
  },
};

// ─── Developer portal ─────────────────────────────────────────────────────────

export const developer = {
  async getApiKeys(): Promise<unknown> {
    return api.get('/developer/api-keys');
  },

  async createApiKey(name: string): Promise<unknown> {
    return api.post('/developer/api-keys', { name });
  },

  async getWebhooks(): Promise<unknown> {
    return api.get('/developer/webhooks');
  },

  async createWebhook(params: { url: string; events: string[] }): Promise<unknown> {
    return api.post('/developer/webhooks', params);
  },
};
