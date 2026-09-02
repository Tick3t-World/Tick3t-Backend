import { apiClient, ApiError, BASE_URL, getValidAccessToken, refreshAccessToken, tokenStore } from "./api-base";
import { openVouchLiveWebSocket } from "../../../client-integrations/shared/vouch-live-websocket";

export { ApiError, tokenStore };

export interface VouchUser {
  id: string;
  email: string;
  role: "user" | "organizer" | "admin";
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
  async login(params: {
    email: string;
    password: string;
    role?: "organizer" | "validator";
    validatorCode?: string;
  }): Promise<VouchAuthResponse> {
    const response = await apiClient.post<VouchAuthResponse>("/auth/login", params, { auth: false });
    await tokenStore.setTokens(response.accessToken, response.refreshToken);
    return response;
  },

  async logout(refreshToken: string): Promise<void> {
    await apiClient.post("/auth/logout", { refreshToken });
    await tokenStore.clearTokens();
  },

  getMe(): Promise<VouchUser> {
    return apiClient.get<VouchUser>("/users/me");
  },
};

export interface VouchEvent {
  id: string;
  name: string;
  date: string;
  venue: string;
  ticketsSold: number;
  ticketsValidated: number;
  status: "upcoming" | "active" | "completed";
  eventCode?: string;
  capacity?: number;
  organizerName?: string;
  description?: string;
}

function formatEvent(event: any): VouchEvent {
  const date = event.date ?? (event.startsAt ? new Date(event.startsAt).toISOString().split("T")[0] : "");
  return {
    id: event.id,
    name: event.name ?? event.title ?? "Untitled event",
    date,
    venue: event.venue ?? event.venueName ?? event.locationCity ?? "",
    ticketsSold: Number(event.ticketsSold ?? event.totalSold ?? event._count?.tickets ?? 0),
    ticketsValidated: Number(event.ticketsValidated ?? 0),
    status: event.status ?? "upcoming",
    eventCode: event.eventCode,
    capacity: Number(event.capacity ?? event.totalCapacity ?? 0),
    organizerName: event.organizerName ?? event.organizer?.businessName,
    description: event.description ?? "",
  };
}

export const vouchEvents = {
  async list(): Promise<VouchEvent[]> {
    const events = await apiClient.get<any[]>("/vouch/events");
    return events.map(formatEvent);
  },

  async joinByCode(eventCode: string): Promise<unknown> {
    return apiClient.post("/vouch/events/join", { eventCode: eventCode.trim().toUpperCase() });
  },

  async getByCode(code: string): Promise<VouchEvent> {
    const event = await apiClient.get<any>(`/vouch/events/by-code/${encodeURIComponent(code.trim().toUpperCase())}`);
    return formatEvent(event);
  },

  getStats(eventId: string): Promise<{
    totalScans: number;
    validTickets: number;
    invalidTickets: number;
    suspiciousTickets: number;
    capacity: number;
    attendanceRate: number;
    recentScans: any[];
  }> {
    return apiClient.get(`/vouch/events/${eventId}/stats`);
  },

  getActivity(eventId: string, limit = 50): Promise<any[]> {
    return apiClient.get(`/vouch/events/${eventId}/activity?limit=${limit}`);
  },
};

export type ScanResult = "valid" | "invalid" | "suspicious";

export interface ScanResponse {
  result: ScanResult;
  reason?: string;
  ticket: {
    id: string;
    seatInfo: string | null;
    status: string;
    event?: { title: string } | string;
    tier?: { name: string } | string;
    owner?: { profile?: { displayName: string } | null } | string;
  } | null;
  timestamp: string;
}

export interface OfflineSyncResult {
  payload: string;
  eventId: string;
  gateLocation?: string;
  timestamp: string;
  result: ScanResult | "error";
  synced: boolean;
  error?: string;
}

export const scanner = {
  validate(params: { payload: string; eventId: string; gateLocation?: string }): Promise<ScanResponse> {
    return apiClient.post<ScanResponse>("/vouch/validate", params);
  },

  syncOffline(scans: Array<{
    payload: string;
    eventId: string;
    gateLocation?: string;
    timestamp: string;
  }>): Promise<{ synced: number; results: OfflineSyncResult[] }> {
    return apiClient.post("/vouch/sync", { scans });
  },

  openWebSocket(
    eventId: string,
    handlers: {
      onStats?: (stats: { valid: number; invalid: number; suspicious: number; total: number }) => void;
      onScan?: (scan: ScanResponse) => void;
      onError?: (error: Event) => void;
    },
  ): () => void {
    return openVouchLiveWebSocket({
      eventId,
      wsBaseUrl: BASE_URL,
      getAccessToken: getValidAccessToken,
      refreshAccessToken,
      handlers,
      createSocket: (url) => new WebSocket(url),
    });
  },
};

export interface VouchValidator {
  id: string;
  userId: string;
  role: "admin" | "supervisor" | "validator";
  status: "active" | "inactive";
  gateAssignment: string | null;
  createdAt: string;
  joinedAt?: string;
  lastActivityAt?: string | null;
  scanCount?: number;
  user: {
    email: string;
    profile: { displayName: string; avatarUrl: string | null } | null;
  };
}

export const validators = {
  list(eventId: string): Promise<VouchValidator[]> {
    return apiClient.get(`/vouch/events/${eventId}/staff`);
  },
  add(eventId: string, params: {
    email: string;
    role?: "admin" | "supervisor" | "validator";
    gateAssignment?: string;
  }): Promise<VouchValidator> {
    return apiClient.post(`/vouch/events/${eventId}/staff`, params);
  },
  remove(eventId: string, staffId: string): Promise<void> {
    return apiClient.delete(`/vouch/events/${eventId}/staff/${staffId}`);
  },
};

export const flagging = {
  getFlagged(eventId: string): Promise<any[]> {
    return apiClient.get(`/vouch/events/${eventId}/flagged`);
  },
  resolve(flagId: string, notes?: string): Promise<any> {
    return apiClient.patch(`/vouch/flagged/${flagId}/resolve`, { notes });
  },
};