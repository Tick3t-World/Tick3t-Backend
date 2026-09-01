
import React, { createContext, useContext, useState, useEffect } from "react";
import { Event, EventStaff, TeamActivity } from "@/types/event";

interface EventContextType {
  currentEvent: Event | null;
  eventStaff: EventStaff[];
  teamActivity: TeamActivity[];
  userRole: string;
  userType: 'organizer' | 'validator';
  setCurrentEvent: (event: Event | null) => void;
  setUserType: (type: 'organizer' | 'validator') => void;
  addTeamActivity: (activity: TeamActivity) => void;
  updateStaffActivity: (staffId: string) => void;
  addStaffMember: (staff: EventStaff) => void;
}

const EventContext = createContext<EventContextType | undefined>(undefined);

export const EventProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentEvent, setCurrentEvent] = useState<Event | null>(null);
  const [eventStaff, setEventStaff] = useState<EventStaff[]>([]);
  const [teamActivity, setTeamActivity] = useState<TeamActivity[]>([]);
  const [userRole, setUserRole] = useState("staff");
  const [userType, setUserType] = useState<'organizer' | 'validator'>('validator');

  useEffect(() => {
    if (currentEvent) {
      // Simulate loading event staff
      const mockStaff: EventStaff[] = [
        {
          id: "staff1",
          eventId: currentEvent.id,
          userId: "user1",
          name: "John Smith",
          email: "john@event.com",
          role: "supervisor",
          gateAssignment: "Gate A",
          status: "active",
          joinedAt: "2024-01-15 08:00:00",
          lastActivity: "2024-01-15 14:35:00",
          scanCount: 156
        },
        {
          id: "staff2",
          eventId: currentEvent.id,
          userId: "user2",
          name: "Sarah Connor",
          email: "sarah@event.com",
          role: "validator",
          gateAssignment: "Gate B",
          status: "active",
          joinedAt: "2024-01-15 08:15:00",
          lastActivity: "2024-01-15 14:34:00",
          scanCount: 142
        },
        {
          id: "staff3",
          eventId: currentEvent.id,
          userId: "user3",
          name: "Mike Johnson",
          email: "mike@event.com",
          role: "validator",
          gateAssignment: "Gate C",
          status: "active",
          joinedAt: "2024-01-15 08:30:00",
          lastActivity: "2024-01-15 14:33:00",
          scanCount: 98
        }
      ];
      setEventStaff(mockStaff);

      // Simulate team activity
      const mockActivity: TeamActivity[] = [
        {
          staffId: "staff1",
          staffName: "John Smith",
          action: "scan",
          timestamp: new Date().toISOString(),
          details: { ticketId: "tick3t_001", gate: "Gate A" }
        },
        {
          staffId: "staff2", 
          staffName: "Sarah Connor",
          action: "scan",
          timestamp: new Date(Date.now() - 60000).toISOString(),
          details: { ticketId: "tick3t_002", gate: "Gate B" }
        }
      ];
      setTeamActivity(mockActivity);
    }
  }, [currentEvent]);

  const addTeamActivity = (activity: TeamActivity) => {
    setTeamActivity(prev => [activity, ...prev.slice(0, 49)]); // Keep last 50 activities
  };

  const updateStaffActivity = (staffId: string) => {
    setEventStaff(prev => prev.map(staff => 
      staff.id === staffId 
        ? { ...staff, lastActivity: new Date().toISOString(), scanCount: staff.scanCount + 1 }
        : staff
    ));
  };

  const addStaffMember = (staff: EventStaff) => {
    setEventStaff(prev => [...prev, staff]);
  };

  return (
    <EventContext.Provider value={{
      currentEvent,
      eventStaff,
      teamActivity,
      userRole,
      userType,
      setCurrentEvent,
      setUserType,
      addTeamActivity,
      updateStaffActivity,
      addStaffMember
    }}>
      {children}
    </EventContext.Provider>
  );
};

export const useEvent = () => {
  const context = useContext(EventContext);
  if (context === undefined) {
    throw new Error("useEvent must be used within an EventProvider");
  }
  return context;
};
