/**
 * Vouch Mobile — API service layer
 *
 * Drop into: artifacts/mobile/lib/api.ts
 * Requires:  lib/api-base.ts (from client-integrations/shared/api-base.ts)
 *
 * Replaces all AuthContext mock data with real backend calls.
 */

import { apiClient, tokenStore, ApiError, refreshAccessToken } from './api-base';
export { tokenStore, ApiError };

const WS_BASE_URL =
  (typeof process !== 'undefined' && process.env.EXPO_PUBLIC_API_URL) ||
  'http://localhost:3000';

// ─── Auth ─────────────────────────────────────────────────────────────────────

export interface VouchUser {
  id: string;
  email: string;
  role: 'user' | 'organizer' | 'admin';
  profile: {
    displayName: string;
    avatarUrl: string | null;
  } | null;
}

export interface VouchAuthResponse {
  user: VouchUser;
  accessToken: string;
  refreshToken: string;
  staffContext?: {
    id: string;
    eventId: string;
    role: string;
    status: string;
    event: { id: string; title: string; startsAt: string };
  } | null;
}

export const auth = {
  /**
   * Login for both organizers and validators.
   * - Organizers: provide email + password
   * - Validators:  provide email + password + validatorCode (6-char event join code)
   *   The backend will return staffContext linking them to their assigned event(s).
   */
  async login(params: {
    email: string;
    password: string;
    role?: 'organizer' | 'validator';
    validatorCode?: string;
  }): Promise<VouchAuthResponse> {
    const res = await apiClient.post<VouchAuthResponse>('/auth/login', params, { auth: false });
    await tokenStore.setTokens(res.accessToken, res.refreshToken);
    return res;
  },

  async logout(refreshToken: string): Promise<void> {
    await apiClient.post<void>('/auth/logout', { refreshToken });
    await tokenStore.clearTokens();
  },

  async getMe(): Promise<VouchUser> {
    return apiClient.get<VouchUser>('/users/me');
  },
};

// ─── Vouch events (organizer home) ───────────────────────────────────────────

export interface VouchEvent {
  id: string;
  name: string;    // = event.title
  date: string;    // ISO date string "2026-08-15"
  venue: string;   // = venueName or locationCity
  ticketsSold: number;
  ticketsValidated: number;
  status: 'upcoming' | 'active' | 'completed';
}

export const vouchEvents = {
  /** Organizer's events formatted for the Vouch dashboard home screen */
  async list(): Promise<VouchEvent[]> {
    return apiClient.get<VouchEvent[]>('/vouch/events');
  },

  /** Join an event as a validator using the 6-char event code */
  async joinByCode(eventCode: string): Promise<unknown> {
    return apiClient.post('/vouch/events/join', { eventCode });
  },

  /** Get event info by code (used on the join screen before login) */
  async getByCode(code: string): Promise<VouchEvent & { eventCode: string }> {
    return apiClient.get(`/vouch/events/by-code/${code}`);
  },

  /** Real-time scan stats for an event */
  async getStats(eventId: string): Promise<{
    totalScans: number;
    validTickets: number;
    invalidTickets: number;
    suspiciousTickets: number;
    capacity: number;
    attendanceRate: number;
    recentScans: unknown[];
  }> {
    return apiClient.get(`/vouch/events/${eventId}/stats`);
  },

  /** Recent team activity (scan log) */
  async getActivity(eventId: string, limit = 50): Promise<unknown[]> {
    return apiClient.get(`/vouch/events/${eventId}/activity?limit=${limit}`);
  },
};

// ─── Ticket validation (scan) ─────────────────────────────────────────────────

export type ScanResult = 'valid' | 'invalid' | 'suspicious';

export interface ScanResponse {
  result: ScanResult;
  reason: string;
  ticket: {
    id: string;
    seatInfo: string | null;
    status: string;
    event: { title: string };
    tier: { name: string };
    owner: { profile: { displayName: string } | null };
  } | null;
  timestamp: string;
}

export const scanner = {
  /**
   * Validate a scanned ticket QR code.
   * @param payload — the signed JWT payload from the ticket QR code
   * @param eventId — the event being checked into
   * @param gateLocation — optional gate label (e.g. "Gate A")
   */
  async validate(params: {
    payload: string;
    eventId: string;
    gateLocation?: string;
  }): Promise<ScanResponse> {
    return apiClient.post<ScanResponse>('/vouch/validate', params);
  },

  /**
   * Batch sync offline scans made while the device had no connectivity.
   */
  async syncOffline(scans: Array<{
    payload: string;
    eventId: string;
    gateLocation?: string;
    timestamp: string;
  }>): Promise<{ synced: number; results: ScanResponse[] }> {
    return apiClient.post('/vouch/sync', { scans });
  },

  /**
   * Open a WebSocket connection for real-time scan updates from all validators.
   * Returns a cleanup function — call it when unmounting.
   *
   * onStats is called immediately with current stats and on every update.
   * onScan is called for each scan_result event.
   */
  openWebSocket(
    eventId: string,
    handlers: {
      onStats?: (stats: {
        valid: number;
        invalid: number;
        suspicious: number;
        total: number;
      }) => void;
      onScan?: (scan: ScanResponse) => void;
      onError?: (err: Event) => void;
    }
  ): () => void {
    const getToken = async () => {
      const token = await tokenStore.getAccessToken();
      return token ?? '';
    };

    let ws: WebSocket | null = null;
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectAttempt = 0;

    const connect = async (forceRefresh = false) => {
      if (closed) return;
      let token: string;
      try {
        token = forceRefresh ? await refreshAccessToken() : await getToken();
      } catch {
        return;
      }
      if (closed || !token) return;
      ws = new WebSocket(`${WS_BASE_URL.replace(/^http/, 'ws')}/ws/vouch/${eventId}?token=${token}`);

      ws.onopen = () => {
        reconnectAttempt = 0;
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === 'stats' || msg.type === 'initial_stats' || msg.type === 'stats_update') {
            handlers.onStats?.(msg.data);
          }
          if (msg.type === 'scan_result') handlers.onScan?.(msg.data);
          if (msg.type === 'ping') ws?.send(JSON.stringify({ type: 'pong' }));
        } catch {}
      };
      ws.onerror = (e) => handlers.onError?.(e);
      ws.onclose = (event) => {
        ws = null;
        if (closed) return;
        if (event.code === 1008 && event.reason !== 'Access token expired') {
          closed = true;
          return;
        }
        const delay = Math.min(1000 * 2 ** reconnectAttempt, 15000);
        reconnectAttempt += 1;
        reconnectTimer = setTimeout(
          () => connect(event.code === 1008 && event.reason === 'Access token expired'),
          delay,
        );
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  },
};

// ─── Validators (staff management — organizer only) ───────────────────────────

export interface VouchValidator {
  id: string;
  userId: string;
  role: 'admin' | 'supervisor' | 'validator';
  status: 'active' | 'inactive';
  gateAssignment: string | null;
  createdAt: string;
  user: {
    email: string;
    profile: { displayName: string; avatarUrl: string | null } | null;
  };
}

export const validators = {
  async list(eventId: string): Promise<VouchValidator[]> {
    return apiClient.get<VouchValidator[]>(`/vouch/events/${eventId}/staff`);
  },

  async add(eventId: string, params: {
    email: string;
    role?: 'admin' | 'supervisor' | 'validator';
    gateAssignment?: string;
  }): Promise<VouchValidator> {
    return apiClient.post<VouchValidator>(`/vouch/events/${eventId}/staff`, params);
  },

  async remove(eventId: string, staffId: string): Promise<void> {
    return apiClient.delete<void>(`/vouch/events/${eventId}/staff/${staffId}`);
  },
};

// ─── Flagged tickets ──────────────────────────────────────────────────────────

export const flagging = {
  async getFlagged(eventId: string): Promise<unknown[]> {
    return apiClient.get(`/vouch/events/${eventId}/flagged`);
  },

  async flag(ticketId: string, params: {
    eventId: string;
    reason: string;
    priority?: 'high' | 'medium' | 'low';
  }): Promise<unknown> {
    return apiClient.post(`/vouch/tickets/${ticketId}/flag`, params);
  },

  async resolve(flagId: string, notes?: string): Promise<unknown> {
    return apiClient.patch(`/vouch/flagged/${flagId}/resolve`, { notes });
  },
};
