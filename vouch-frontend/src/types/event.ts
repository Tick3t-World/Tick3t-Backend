
export interface Event {
  id: string;
  name: string;
  description: string;
  date: string;
  location: string;
  eventCode: string;
  capacity: number;
  organizerId: string;
  organizerName: string;
  status: 'upcoming' | 'active' | 'completed';
  ticketsSold?: number;
  ticketsValidated?: number;
  createdAt: string;
  settings: {
    allowOfflineMode: boolean;
    requireDoubleVerification: boolean;
    autoFlagSuspicious: boolean;
  };
}

export interface EventStaff {
  id: string;
  eventId: string;
  userId: string;
  name: string;
  email: string;
  role: 'admin' | 'supervisor' | 'validator';
  gateAssignment?: string;
  status: 'active' | 'inactive';
  joinedAt: string;
  lastActivity: string;
  scanCount: number;
}

export interface TeamActivity {
  staffId: string;
  staffName: string;
  action: 'scan' | 'flag' | 'login' | 'logout';
  timestamp: string;
  details?: any;
}
