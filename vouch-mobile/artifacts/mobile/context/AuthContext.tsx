import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { createContext, useContext, useEffect, useRef, useState } from "react";

import {
  auth,
  scanner,
  tokenStore,
  validators as validatorsApi,
  vouchEvents,
  type BackendUser,
  type EventStats,
  type StaffContext,
  type StaffMember,
  type VouchEvent,
} from "@/lib/api";

export type UserRole = "organizer" | "validator";

export interface User {
  id: string;
  role: UserRole;
  email: string;
  name: string;
  validatorCode?: string;
  assignedEventId?: string;
  gateAssignment?: string;
}

export interface Event extends VouchEvent {}

export interface Validator {
  id: string;
  name: string;
  email: string;
  code: string;
  active: boolean;
  scansToday: number;
  lastSeen: string;
}

export interface ScanRecord {
  id: string;
  ticketId: string;
  holderName: string;
  eventName: string;
  timestamp: string;
  status: "valid" | "invalid" | "already_used";
  gate: string;
}

interface AuthContextValue {
  user: User | null;
  isLoading: boolean;
  events: Event[];
  validators: Validator[];
  scanHistory: ScanRecord[];
  activeEventId: string | null;
  login: (params: {
    email: string;
    password: string;
    role: UserRole;
    validatorCode?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  addScan: (record: Omit<ScanRecord, "id" | "timestamp">) => void;
  toggleValidator: (id: string) => Promise<void>;
  refreshEventData: (eventId?: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const AUTH_KEY = "@vouch_user";

function mapUser(
  backendUser: BackendUser,
  role: UserRole,
  staffContext?: StaffContext | null,
  validatorCode?: string,
): User {
  return {
    id: backendUser.id,
    role,
    email: backendUser.email,
    name: backendUser.profile?.displayName ?? backendUser.email,
    validatorCode,
    assignedEventId: staffContext?.eventId,
    gateAssignment: staffContext?.gateAssignment ?? undefined,
  };
}

function mapStaff(staff: StaffMember): Validator {
  const displayName = staff.user.profile?.displayName ?? staff.user.email;
  return {
    id: staff.id,
    name: displayName,
    email: staff.user.email,
    code: staff.event?.eventCode ?? staff.gateAssignment ?? "",
    active: staff.status === "active",
    scansToday: staff.scanCount,
    lastSeen: staff.lastActivityAt
      ? formatRelativeTime(staff.lastActivityAt)
      : "Never",
  };
}

function mapStatsToScans(stats: EventStats): ScanRecord[] {
  return stats.recentScans.map((scan) => ({
    id: scan.id,
    ticketId: scan.ticketId ?? scan.ticket?.id ?? "Unknown",
    holderName: "Attendee",
    eventName: "",
    timestamp: scan.createdAt,
    status: scan.result === "invalid" && scan.reason?.toLowerCase().includes("already")
      ? "already_used"
      : scan.result === "valid"
        ? "valid"
        : "invalid",
    gate: scan.gateLocation ?? "Gate",
  }));
}

function formatRelativeTime(value: string) {
  const minutes = Math.max(
    0,
    Math.round((Date.now() - new Date(value).getTime()) / 60000),
  );
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}

function eventFromStaffContext(context: StaffContext): Event {
  const start = new Date(context.event.startsAt);
  const now = new Date();
  const status =
    start > now
      ? "upcoming"
      : context.event.endsAt && new Date(context.event.endsAt) < now
        ? "completed"
        : "active";

  return {
    id: context.event.id,
    name: context.event.title,
    date: context.event.startsAt,
    venue: context.event.venueName ?? context.event.locationCity ?? "",
    ticketsSold: 0,
    ticketsValidated: 0,
    status,
  };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [events, setEvents] = useState<Event[]>([]);
  const [validators, setValidators] = useState<Validator[]>([]);
  const [scanHistory, setScanHistory] = useState<ScanRecord[]>([]);
  const [activeEventId, setActiveEventId] = useState<string | null>(null);
  const socketCleanup = useRef<(() => void) | null>(null);

  const loadEventData = async (eventId: string, eventList = events) => {
    const [stats, staff] = await Promise.all([
      vouchEvents.getStats(eventId),
      validatorsApi.list(eventId),
    ]);

    const selectedEvent = eventList.find((event) => event.id === eventId);
    setEvents((current) =>
      current.map((event) =>
        event.id === eventId
          ? {
              ...event,
              ticketsValidated: stats.validTickets,
              ticketsSold: stats.ticketsSold,
            }
          : event,
      ),
    );
    setValidators(staff.map(mapStaff));
    setScanHistory(
      mapStatsToScans(stats).map((scan) => ({
        ...scan,
        eventName: selectedEvent?.name ?? "",
      })),
    );

    socketCleanup.current?.();
    socketCleanup.current = scanner.openWebSocket(eventId, {
      onStats: (liveStats) => {
        setEvents((current) =>
          current.map((event) =>
            event.id === eventId
              ? { ...event, ticketsValidated: liveStats.valid }
              : event,
          ),
        );
      },
      onScan: () => {
        // A scan result is followed by the next stats update. Keeping the
        // history sourced from getStats avoids fabricating ticket details.
        vouchEvents.getStats(eventId).then((latest) => {
          setScanHistory(
            mapStatsToScans(latest).map((scan) => ({
              ...scan,
              eventName: selectedEvent?.name ?? "",
            })),
          );
        }).catch(() => {});
      },
    });
  };

  const refreshEventData = async (eventId = activeEventId ?? undefined) => {
    if (!eventId) return;
    try {
      await loadEventData(eventId);
    } catch {
      // The screen remains usable with the last successful data.
    }
  };

  const loadOrganizerEvents = async () => {
    const list = await vouchEvents.list();
    setEvents(list);
    const firstEvent = list.find((event) => event.status === "active") ?? list[0];
    if (firstEvent) {
      setActiveEventId(firstEvent.id);
      await loadEventData(firstEvent.id, list);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const accessToken = await tokenStore.getAccessToken();
        const saved = await AsyncStorage.getItem(AUTH_KEY);
        if (!accessToken || !saved) return;

        const savedUser = JSON.parse(saved) as User;
        const me = await auth.getMe();
        setUser({ ...savedUser, id: me.id, email: me.email });
        if (savedUser.role === "organizer") {
          await loadOrganizerEvents();
        } else if (savedUser.assignedEventId) {
          setActiveEventId(savedUser.assignedEventId);
          await loadEventData(savedUser.assignedEventId);
        }
      } catch {
        await tokenStore.clearTokens();
        await AsyncStorage.removeItem(AUTH_KEY);
      } finally {
        setIsLoading(false);
      }
    })();

    return () => socketCleanup.current?.();
  }, []);

  const login = async (params: {
    email: string;
    password: string;
    role: UserRole;
    validatorCode?: string;
  }) => {
    try {
      const response = await auth.login(params);
      if (params.role === "validator" && !response.staffContext) {
        await tokenStore.clearTokens();
        return {
          success: false,
          error: "That validator code is not assigned to this account",
        };
      }

      const nextUser = mapUser(
        response.user,
        params.role,
        response.staffContext,
        params.validatorCode,
      );
      setUser(nextUser);
      await AsyncStorage.setItem(AUTH_KEY, JSON.stringify(nextUser));

      if (response.staffContext) {
        const event = eventFromStaffContext(response.staffContext);
        setEvents([event]);
        setActiveEventId(event.id);
        await loadEventData(event.id, [event]);
      } else {
        await loadOrganizerEvents();
      }

      return { success: true };
    } catch (error: any) {
      return {
        success: false,
        error:
          error?.status === 401
            ? "Invalid email or password"
            : error?.message ?? "Unable to sign in",
      };
    }
  };

  const logout = async () => {
    socketCleanup.current?.();
    socketCleanup.current = null;
    await auth.logout();
    await AsyncStorage.removeItem(AUTH_KEY);
    setUser(null);
    setEvents([]);
    setValidators([]);
    setScanHistory([]);
    setActiveEventId(null);
  };

  const addScan = (record: Omit<ScanRecord, "id" | "timestamp">) => {
    setScanHistory((current) => [
      {
        ...record,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
      },
      ...current,
    ]);
  };

  const toggleValidator = async (staffId: string) => {
    const staff = validators.find((validator) => validator.id === staffId);
    if (!staff || !activeEventId) return;

    try {
      if (staff.active) {
        await validatorsApi.remove(activeEventId, staffId);
      } else {
        await validatorsApi.add(activeEventId, {
          email: staff.email,
          role: "validator",
        });
      }
      const updated = await validatorsApi.list(activeEventId);
      setValidators(updated.map(mapStaff));
    } catch {
      // Keep the server state visible if the mutation fails.
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        events,
        validators,
        scanHistory,
        activeEventId,
        login,
        logout,
        addScan,
        toggleValidator,
        refreshEventData,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}