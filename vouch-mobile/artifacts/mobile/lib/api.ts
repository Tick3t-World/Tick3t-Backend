import { apiClient, API_URL, ApiError, tokenStore } from "@/lib/api-base";

export { ApiError, tokenStore };

export type BackendUser = {
  id: string;
  email: string;
  role: "user" | "organizer" | "admin";
  profile: {
    displayName: string;
    avatarUrl: string | null;
  } | null;
};

export type StaffContext = {
  id: string;
  eventId: string;
  role: "admin" | "supervisor" | "validator";
  status: "active" | "inactive";
  gateAssignment: string | null;
  event: {
    id: string;
    title: string;
    eventCode: string;
    startsAt: string;
    endsAt: string | null;
    venueName: string | null;
    locationCity: string | null;
    totalCapacity: number;
    status: string;
  };
};

export type LoginResponse = {
  user: BackendUser;
  accessToken: string;
  refreshToken: string;
  staffContext?: StaffContext | null;
};

export type VouchEvent = {
  id: string;
  name: string;
  date: string;
  venue: string;
  ticketsSold: number;
  ticketsValidated: number;
  status: "upcoming" | "active" | "completed";
};

export type StaffMember = {
  id: string;
  userId: string;
  role: "admin" | "supervisor" | "validator";
  status: "active" | "inactive";
  gateAssignment: string | null;
  joinedAt: string;
  lastActivityAt: string | null;
  scanCount: number;
  user: {
    email: string;
    profile: { displayName: string; avatarUrl: string | null } | null;
  };
  event?: { eventCode: string };
};

export type ScanResponse = {
  result: "valid" | "invalid" | "suspicious";
  reason?: string;
  ticket: {
    id: string;
    seatInfo: string | null;
    status: string;
    event: string;
    tier: string;
    owner: string;
  } | null;
  timestamp: string;
};

export type EventStats = {
  totalScans: number;
  validTickets: number;
  invalidTickets: number;
  suspiciousTickets: number;
  capacity: number;
  ticketsSold: number;
  attendanceRate: number;
  recentScans: Array<{
    id: string;
    ticketId: string | null;
    gateLocation: string | null;
    result: "valid" | "invalid" | "suspicious";
    reason: string | null;
    createdAt: string;
    ticket: { id: string; seatInfo: string | null } | null;
    scanner: { profile: { displayName: string } | null };
  }>;
};

export const auth = {
  async login(params: {
    email: string;
    password: string;
    role: "organizer" | "validator";
    validatorCode?: string;
  }) {
    const response = await apiClient.post<LoginResponse>(
      "/auth/login",
      params,
      { auth: false },
    );
    await tokenStore.setTokens(response.accessToken, response.refreshToken);
    return response;
  },

  async logout() {
    const refreshToken = await tokenStore.getRefreshToken();
    try {
      if (refreshToken) {
        await apiClient.post("/auth/logout", { refreshToken });
      }
    } finally {
      await tokenStore.clearTokens();
    }
  },

  getMe: () => apiClient.get<BackendUser>("/users/me"),
};

function toVouchEvent(event: any): VouchEvent {
  return {
    id: event.id,
    name: event.name ?? event.title,
    date: event.date ?? event.startsAt,
    venue: event.venue ?? event.venueName ?? event.locationCity ?? "",
    ticketsSold: Number(event.ticketsSold ?? 0),
    ticketsValidated: Number(event.ticketsValidated ?? 0),
    status: event.status,
  };
}

export const vouchEvents = {
  async list() {
    const events = await apiClient.get<any[]>("/vouch/events");
    return events.map(toVouchEvent);
  },

  async getByCode(code: string) {
    return apiClient.get<any>(`/vouch/events/by-code/${encodeURIComponent(code)}`);
  },

  async joinByCode(eventCode: string) {
    return apiClient.post("/vouch/events/join", { eventCode });
  },

  getStats: (eventId: string) =>
    apiClient.get<EventStats>(`/vouch/events/${eventId}/stats`),

  getActivity: (eventId: string, limit = 50) =>
    apiClient.get<any[]>(`/vouch/events/${eventId}/activity?limit=${limit}`),
};

export const validators = {
  list: (eventId: string) =>
    apiClient.get<StaffMember[]>(`/vouch/events/${eventId}/staff`),

  add: (eventId: string, params: {
    email: string;
    role?: "admin" | "supervisor" | "validator";
    gateAssignment?: string;
  }) => apiClient.post<StaffMember>(`/vouch/events/${eventId}/staff`, params),

  remove: (eventId: string, staffId: string) =>
    apiClient.delete<void>(`/vouch/events/${eventId}/staff/${staffId}`),
};

export const scanner = {
  validate: (params: {
    payload: string;
    eventId: string;
    gateLocation?: string;
    deviceInfo?: Record<string, unknown>;
  }) => apiClient.post<ScanResponse>("/vouch/validate", params),

  syncOffline: (scans: Array<{
    payload: string;
    eventId: string;
    gateLocation?: string;
    timestamp: string;
    deviceInfo?: Record<string, unknown>;
  }>) => apiClient.post<{ synced: number; results: unknown[] }>("/vouch/sync", { scans }),

  openWebSocket(
    eventId: string,
    handlers: {
      onStats?: (stats: {
        valid: number;
        invalid: number;
        suspicious: number;
        total: number;
      }) => void;
      onScan?: (scan: unknown) => void;
      onError?: (event: Event) => void;
    },
  ) {
    let socket: WebSocket | null = null;
    let closed = false;

    tokenStore.getAccessToken().then((token) => {
      if (closed || !token) return;

      const wsUrl = API_URL.replace(/^http/, "ws");
      socket = new WebSocket(
        `${wsUrl}/ws/vouch/${encodeURIComponent(eventId)}?token=${encodeURIComponent(token)}`,
      );

      socket.onmessage = (message) => {
        try {
          const payload = JSON.parse(message.data);
          if (
            payload.type === "initial_stats" ||
            payload.type === "stats_update"
          ) {
            handlers.onStats?.(payload.data);
          } else if (payload.type === "scan_result") {
            handlers.onScan?.(payload);
          }
        } catch {
          // Ignore malformed messages; the next server update remains usable.
        }
      };
      socket.onerror = (event) => handlers.onError?.(event);
      socket.onclose = () => {
        socket = null;
      };
    });

    return () => {
      closed = true;
      socket?.close();
    };
  },
};