import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { auth, scanner, tokenStore, validators, vouchEvents, type VouchAuthResponse, type VouchEvent, type VouchUser } from "@/lib/api";
import { Event, EventStaff, TeamActivity } from "@/types/event";

export interface EventStats {
  totalScans: number;
  validTickets: number;
  invalidTickets: number;
  suspiciousTickets: number;
  capacity: number;
  attendanceRate: number;
  recentScans: any[];
}

interface EventContextType {
  currentEvent: Event | null;
  events: Event[];
  eventStaff: EventStaff[];
  teamActivity: TeamActivity[];
  stats: EventStats;
  user: VouchUser | null;
  userRole: string;
  userType: "organizer" | "validator";
  isLoading: boolean;
  setCurrentEvent: (event: Event | null) => void;
  selectEvent: (eventId: string) => void;
  setUserType: (type: "organizer" | "validator") => void;
  login: (params: {
    email: string;
    password: string;
    role: "organizer" | "validator";
    validatorCode?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshEventData: () => Promise<void>;
  addTeamActivity: (activity: TeamActivity) => void;
  updateStaffActivity: (staffId: string) => void;
  addStaffMember: (staff: EventStaff) => void;
  removeStaffMember: (staffId: string) => void;
}

const EVENT_KEY = "vouch_current_event";
const USER_KEY = "vouch_user";

const emptyStats: EventStats = {
  totalScans: 0,
  validTickets: 0,
  invalidTickets: 0,
  suspiciousTickets: 0,
  capacity: 0,
  attendanceRate: 0,
  recentScans: [],
};

function toEvent(event: VouchEvent | any): Event {
  return {
    id: event.id,
    name: event.name ?? event.title ?? "Untitled event",
    description: event.description ?? "",
    date: event.date ?? (event.startsAt ? new Date(event.startsAt).toISOString().split("T")[0] : ""),
    location: event.venue ?? event.location ?? event.venueName ?? event.locationCity ?? "Location not set",
    eventCode: event.eventCode ?? "",
    capacity: Number(event.capacity ?? event.totalCapacity ?? 0),
    organizerId: event.organizerId ?? "",
    organizerName: event.organizerName ?? event.organizer?.businessName ?? "",
    status: event.status ?? "upcoming",
    ticketsSold: Number(event.ticketsSold ?? 0),
    ticketsValidated: Number(event.ticketsValidated ?? 0),
    createdAt: event.createdAt ?? new Date().toISOString(),
    settings: {
      allowOfflineMode: true,
      requireDoubleVerification: false,
      autoFlagSuspicious: true,
    },
  };
}

function toStaff(staff: any, eventId: string): EventStaff {
  return {
    id: staff.id,
    eventId,
    userId: staff.userId,
    name: staff.user?.profile?.displayName ?? staff.user?.email ?? "Unnamed staff member",
    email: staff.user?.email ?? "",
    role: staff.role,
    gateAssignment: staff.gateAssignment ?? "",
    status: staff.status,
    joinedAt: staff.joinedAt ?? staff.createdAt,
    lastActivity: staff.lastActivityAt ?? staff.joinedAt ?? staff.createdAt,
    scanCount: Number(staff.scanCount ?? 0),
  };
}

function toActivity(activity: any): TeamActivity {
  const action = activity.action === "scan" || activity.action === "flag" || activity.action === "logout"
    ? activity.action
    : "login";
  return {
    staffId: activity.staffId ?? activity.staff?.id ?? "",
    staffName: activity.staff?.profile?.displayName ?? activity.staff?.email ?? "Team member",
    action,
    timestamp: activity.createdAt ?? activity.timestamp ?? new Date().toISOString(),
    details: activity.detailsJson ?? activity.details,
  };
}

const EventContext = createContext<EventContextType | undefined>(undefined);

export const EventProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentEvent, setCurrentEventState] = useState<Event | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [eventStaff, setEventStaff] = useState<EventStaff[]>([]);
  const [teamActivity, setTeamActivity] = useState<TeamActivity[]>([]);
  const [stats, setStats] = useState<EventStats>(emptyStats);
  const [user, setUser] = useState<VouchUser | null>(null);
  const [userRole, setUserRole] = useState("staff");
  const [userType, setUserTypeState] = useState<"organizer" | "validator">("validator");
  const [isLoading, setIsLoading] = useState(true);

  const loadEvents = useCallback(async () => {
    const liveEvents = (await vouchEvents.list()).map(toEvent);
    setEvents(liveEvents);
    setCurrentEventState((selected) => {
      const cachedId = localStorage.getItem(EVENT_KEY);
      return liveEvents.find((event) => event.id === cachedId) ?? selected ?? liveEvents[0] ?? null;
    });
  }, []);

  const loadEventData = useCallback(async (eventId: string) => {
    const [liveStats, liveStaff, liveActivity] = await Promise.all([
      vouchEvents.getStats(eventId),
      validators.list(eventId),
      vouchEvents.getActivity(eventId),
    ]);
    setStats(liveStats);
    setEventStaff(liveStaff.map((staff) => toStaff(staff, eventId)));
    setTeamActivity(liveActivity.map(toActivity));
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const accessToken = await tokenStore.getAccessToken();
        if (!accessToken) return;
        const cachedUser = localStorage.getItem(USER_KEY);
        const me = await auth.getMe();
        if (!mounted) return;
        setUser(me);
        setUserTypeState(me.role === "organizer" || me.role === "admin" ? "organizer" : "validator");
        setUserRole(cachedUser ? (JSON.parse(cachedUser).staffRole ?? me.role) : me.role);
        if (cachedUser) {
          const cached = JSON.parse(cachedUser);
          if (cached.assignedEventId) {
            localStorage.setItem(EVENT_KEY, cached.assignedEventId);
          }
        }
        if (me.role === "organizer" || me.role === "admin") {
          await loadEvents();
        } else if (cachedUser) {
          const cached = JSON.parse(cachedUser);
          if (cached.assignedEvent) setCurrentEventState(toEvent(cached.assignedEvent));
        }
      } catch {
        await tokenStore.clearTokens();
        localStorage.removeItem(USER_KEY);
        localStorage.removeItem(EVENT_KEY);
      } finally {
        if (mounted) setIsLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [loadEvents]);

  useEffect(() => {
    if (!currentEvent || !user) {
      setEventStaff([]);
      setTeamActivity([]);
      setStats(emptyStats);
      return;
    }

    let mounted = true;
    const eventId = currentEvent.id;
    loadEventData(eventId).catch(() => {
      if (mounted) {
        setEventStaff([]);
        setTeamActivity([]);
      }
    });

    const cleanupSocket = scanner.openWebSocket(eventId, {
      onStats: (liveStats) => {
        if (!mounted) return;
        setStats((previous) => ({
          ...previous,
          totalScans: liveStats.total,
          validTickets: liveStats.valid,
          invalidTickets: liveStats.invalid,
          suspiciousTickets: liveStats.suspicious,
          attendanceRate: previous.capacity
            ? Math.round((liveStats.valid / previous.capacity) * 100)
            : previous.attendanceRate,
        }));
      },
      onScan: () => {
        loadEventData(eventId).catch(() => undefined);
      },
    });

    return () => {
      mounted = false;
      cleanupSocket();
    };
  }, [currentEvent, user, loadEventData]);

  const setCurrentEvent = (event: Event | null) => {
    setCurrentEventState(event);
    if (event) localStorage.setItem(EVENT_KEY, event.id);
    else localStorage.removeItem(EVENT_KEY);
  };

  const selectEvent = (eventId: string) => {
    const event = events.find((candidate) => candidate.id === eventId);
    if (event) setCurrentEvent(event);
  };

  const setUserType = (type: "organizer" | "validator") => {
    setUserTypeState(type);
    setUserRole(type);
  };

  const login = async (params: {
    email: string;
    password: string;
    role: "organizer" | "validator";
    validatorCode?: string;
  }) => {
    try {
      const response: VouchAuthResponse = await auth.login(params);
      if (
        params.role === "organizer" &&
        response.user.role !== "organizer" &&
        response.user.role !== "admin"
      ) {
        await tokenStore.clearTokens();
        return { success: false, error: "This account does not have organizer access" };
      }
      if (params.role === "validator" && !response.staffContext?.eventId) {
        await tokenStore.clearTokens();
        return { success: false, error: "No active event assignment found for this validator code" };
      }

      setUser(response.user);
      setUserTypeState(params.role);
      setUserRole(response.staffContext?.role ?? params.role);
      const cachedUser = {
        ...response.user,
        assignedEventId: response.staffContext?.eventId,
        assignedEvent: response.staffContext?.event,
        staffRole: response.staffContext?.role,
      };
      localStorage.setItem(USER_KEY, JSON.stringify(cachedUser));

      if (params.role === "organizer") {
        await loadEvents();
      } else if (response.staffContext?.event) {
        setCurrentEvent(toEvent(response.staffContext.event));
      }
      return { success: true };
    } catch (error: any) {
      setUser(null);
      if (error?.status === 401) return { success: false, error: "Invalid email or password" };
      return { success: false, error: error?.message ?? "Login failed" };
    }
  };

  const logout = async () => {
    try {
      const refreshToken = await tokenStore.getRefreshToken();
      if (refreshToken) await auth.logout(refreshToken);
    } catch {
      await tokenStore.clearTokens();
    }
    setUser(null);
    setEvents([]);
    setCurrentEventState(null);
    setEventStaff([]);
    setTeamActivity([]);
    setStats(emptyStats);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(EVENT_KEY);
  };

  const refreshEventData = async () => {
    if (currentEvent) await loadEventData(currentEvent.id);
    if (userType === "organizer") await loadEvents();
  };

  return (
    <EventContext.Provider value={{
      currentEvent,
      events,
      eventStaff,
      teamActivity,
      stats,
      user,
      userRole,
      userType,
      isLoading,
      setCurrentEvent,
      selectEvent,
      setUserType,
      login,
      logout,
      refreshEventData,
      addTeamActivity: (activity) => setTeamActivity((previous) => [activity, ...previous].slice(0, 50)),
      updateStaffActivity: (staffId) => setEventStaff((previous) => previous.map((staff) =>
        staff.id === staffId
          ? { ...staff, lastActivity: new Date().toISOString(), scanCount: staff.scanCount + 1 }
          : staff
      )),
      addStaffMember: (staff) => setEventStaff((previous) => [...previous, staff]),
      removeStaffMember: (staffId) => setEventStaff((previous) => previous.filter((staff) => staff.id !== staffId)),
    }}>
      {children}
    </EventContext.Provider>
  );
};

export const useEvent = () => {
  const context = useContext(EventContext);
  if (!context) throw new Error("useEvent must be used within an EventProvider");
  return context;
};