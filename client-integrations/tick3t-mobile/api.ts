/**
 * Tick3t Mobile — API service layer
 *
 * Drop into: artifacts/tick3t/lib/api.ts
 * Requires:  lib/api-base.ts (from client-integrations/shared/api-base.ts)
 *
 * Replaces all AppContext mock data with real backend calls.
 */

import { apiClient, tokenStore, ApiError } from './api-base';

// Re-export so consumers can import from one place
export { tokenStore, ApiError };

// ─── Auth ─────────────────────────────────────────────────────────────────────

export interface AuthUser {
  id: string;
  email: string;
  role: 'user' | 'organizer' | 'admin';
  profile: {
    displayName: string;
    avatarUrl: string | null;
  } | null;
}

export interface AuthResponse {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
}

export const auth = {
  async login(email: string, password: string): Promise<AuthResponse> {
    const res = await apiClient.post<AuthResponse>('/auth/login', { email, password }, { auth: false });
    await tokenStore.setTokens(res.accessToken, res.refreshToken);
    return res;
  },

  async register(params: {
    email: string;
    password: string;
    displayName: string;
    role?: 'user' | 'organizer';
    businessName?: string;
  }): Promise<AuthResponse> {
    const res = await apiClient.post<AuthResponse>('/auth/register', params, { auth: false });
    await tokenStore.setTokens(res.accessToken, res.refreshToken);
    return res;
  },

  async logout(refreshToken: string): Promise<void> {
    await apiClient.post<void>('/auth/logout', { refreshToken });
    await tokenStore.clearTokens();
  },

  async getMe(): Promise<AuthUser> {
    return apiClient.get<AuthUser>('/users/me');
  },
};

// ─── Events ───────────────────────────────────────────────────────────────────

export interface TicketTier {
  id: string;
  name: string;
  description: string | null;
  tierType: 'general' | 'vip' | 'early_bird' | 'group' | 'student';
  price: number;
  currency: string;
  totalSupply: number;
  remainingSupply: number;
  perks: string[];
}

export interface Event {
  id: string;
  title: string;
  // Mobile-friendly convenience fields
  name: string;           // same as title
  date: string;           // "August 15, 2026"
  time: string;           // "9:00 PM"
  image: string | null;   // coverImageUrl alias
  location: string | null;
  fullAddress: string | null;
  price: number;          // lowest tier price
  available: number;      // tickets remaining
  total: number;          // totalCapacity
  attendees: number;      // tickets sold
  organizer: string | null;         // businessName
  isVerifiedOrganizer: boolean;
  tags: string[];
  amenities: string[];
  tiers: TicketTier[];
  featured: boolean;
  // Raw fields also included
  startsAt: string;
  endsAt: string | null;
  coverImageUrl: string | null;
  locationCity: string | null;
  category: string | null;
  description: string | null;
}

export interface EventsResponse {
  events: Event[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export const events = {
  async list(params?: {
    category?: string;
    locationCity?: string;
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    priceMin?: number;
    priceMax?: number;
    page?: number;
    limit?: number;
  }): Promise<EventsResponse> {
    const qs = params ? '?' + new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v != null)
        .map(([k, v]) => [k, String(v)])
    ).toString() : '';
    return apiClient.get<EventsResponse>(`/events${qs}`);
  },

  async get(id: string): Promise<Event> {
    return apiClient.get<Event>(`/events/${id}`);
  },
};

// ─── Tickets (Vault) ──────────────────────────────────────────────────────────

export interface PurchasedTicket {
  id: string;
  keyCode: string;          // ticketCode alias (for QR display)
  holderName: string | null;
  eventId: string;
  eventTitle: string | null;
  eventDate: string | null;
  eventTime: string | null;
  eventLocation: string | null;
  eventImage: string | null;
  tierName: string | null;
  tierPrice: number | null;
  purchasedAt: string;
  vaultStatus: 'upcoming' | 'past' | 'cancelled';
  isNFT: boolean;
  status: string;
  listing: {
    id: string;
    askingPrice: number;
    status: string;
  } | null;
}

export interface VaultResponse {
  tickets: PurchasedTicket[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  stats: {
    eventsAttended: number;
    upcoming: number;
    totalSpent: number;
    resaleEarnings: number;
  };
}

export const tickets = {
  async getVault(params?: {
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<VaultResponse> {
    const qs = params ? '?' + new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v != null)
        .map(([k, v]) => [k, String(v)])
    ).toString() : '';
    return apiClient.get<VaultResponse>(`/tickets/vault${qs}`);
  },

  async getQr(ticketId: string): Promise<{ payload: string; dataUrl: string }> {
    return apiClient.get<{ payload: string; dataUrl: string }>(`/tickets/${ticketId}/qr`);
  },

  async transfer(ticketId: string, toEmail: string): Promise<{ message: string }> {
    return apiClient.post<{ message: string }>(`/tickets/${ticketId}/transfer`, { toEmail });
  },
};

// ─── Marketplace ──────────────────────────────────────────────────────────────

export interface MarketplaceListing {
  id: string;
  ticketId: string;
  eventId: string | null;
  eventTitle: string | null;
  eventDate: string | null;
  eventLocation: string | null;
  eventImage: string | null;
  eventCategory: string | null;
  tierName: string | null;
  originalPrice: number | null;
  resalePrice: number;          // askingPrice alias
  seller: string | null;        // displayName alias
  sellerVerified: boolean;
  quantity: number;             // always 1
  listed: string;               // createdAt alias
  pendingOffers: number;
}

export interface MarketplaceResponse {
  listings: MarketplaceListing[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export const marketplace = {
  async list(params?: {
    search?: string;
    category?: string;
    priceMin?: number;
    priceMax?: number;
    city?: string;
    sortBy?: 'date' | 'price_asc' | 'price_desc';
    page?: number;
    limit?: number;
  }): Promise<MarketplaceResponse> {
    const qs = params ? '?' + new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v != null)
        .map(([k, v]) => [k, String(v)])
    ).toString() : '';
    return apiClient.get<MarketplaceResponse>(`/marketplace${qs}`);
  },

  async getListing(listingId: string): Promise<MarketplaceListing> {
    return apiClient.get<MarketplaceListing>(`/marketplace/${listingId}`);
  },

  /**
   * Create a new marketplace listing.
   * Tick3t mobile calls this as "Add to marketplace" from the ticket vault.
   */
  async createListing(params: {
    ticketId: string;
    askingPrice: number;
    description?: string;
    expiresAt?: string;
  }): Promise<MarketplaceListing> {
    return apiClient.post<MarketplaceListing>('/marketplace/listings', params);
  },

  async cancelListing(listingId: string): Promise<void> {
    return apiClient.delete<void>(`/marketplace/${listingId}`);
  },

  async buy(listingId: string, phone?: string): Promise<{
    paymentId: string;
    redirectUrl: string;
    pollUrl: string;
    amount: number;
    reference: string;
  }> {
    return apiClient.post(`/marketplace/${listingId}/buy`, { phone });
  },

  async makeOffer(listingId: string, params: {
    offerAmount: number;
    note?: string;
  }): Promise<unknown> {
    return apiClient.post(`/marketplace/${listingId}/offer`, params);
  },
};

// ─── Notifications ────────────────────────────────────────────────────────────

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
  data: Record<string, unknown> | null;
}

export interface NotificationsResponse {
  notifications: AppNotification[];
  unreadCount: number;
  page: number;
  limit: number;
}

export const notifications = {
  async list(page = 1, limit = 20): Promise<NotificationsResponse> {
    return apiClient.get<NotificationsResponse>(`/users/me/notifications?page=${page}&limit=${limit}`);
  },

  async markRead(notificationId: string): Promise<AppNotification> {
    return apiClient.patch<AppNotification>(`/users/me/notifications/${notificationId}/read`);
  },

  async markAllRead(): Promise<{ message: string }> {
    return apiClient.post<{ message: string }>('/users/me/notifications/read-all');
  },
};

// ─── User profile ─────────────────────────────────────────────────────────────

export const users = {
  async getMe(): Promise<AuthUser> {
    return apiClient.get<AuthUser>('/users/me');
  },

  async updateMe(params: {
    displayName?: string;
    avatarUrl?: string;
    bio?: string;
    phone?: string;
  }): Promise<AuthUser> {
    return apiClient.patch<AuthUser>('/users/me', params);
  },
};
