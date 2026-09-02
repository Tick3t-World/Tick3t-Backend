import { useState } from "react";
import {
  ArrowRight,
  Calendar,
  LogOut,
  Moon,
  Sun,
  Ticket,
  Users,
  Zap,
} from "lucide-react";

import "./_group.css";

type EventStatus = "upcoming" | "active" | "completed";
type ScanStatus = "valid" | "invalid" | "already_used";

const events = [
  { id: "evt1", name: "TechConf 2026", date: "2026-05-15", venue: "Convention Center, Hall A", ticketsSold: 500, ticketsValidated: 342, status: "active" as EventStatus },
  { id: "evt2", name: "Music Festival", date: "2026-06-20", venue: "City Park Main Stage", ticketsSold: 2000, ticketsValidated: 0, status: "upcoming" as EventStatus },
  { id: "evt3", name: "Business Summit", date: "2026-04-28", venue: "Hotel Grand Ballroom", ticketsSold: 300, ticketsValidated: 298, status: "completed" as EventStatus },
  { id: "evt4", name: "Art Exhibition", date: "2026-07-10", venue: "City Gallery", ticketsSold: 150, ticketsValidated: 0, status: "upcoming" as EventStatus },
];

const validators = [
  { id: "val1", name: "Alex Chen", email: "alex@event.com", code: "VAL001", active: true, scansToday: 89, lastSeen: "2 min ago" },
  { id: "val2", name: "Maria Garcia", email: "maria@event.com", code: "VAL002", active: true, scansToday: 134, lastSeen: "5 min ago" },
  { id: "val3", name: "James Wilson", email: "james@event.com", code: "VAL003", active: false, scansToday: 0, lastSeen: "2 hours ago" },
  { id: "val4", name: "Sarah Kim", email: "sarah@event.com", code: "VAL004", active: true, scansToday: 67, lastSeen: "1 min ago" },
];

const scanHistory = [
  { id: "s1", ticketId: "TKT-8821", holderName: "David Park", eventName: "TechConf 2026", minutesAgo: 2, status: "valid" as ScanStatus, gate: "Gate A" },
  { id: "s2", ticketId: "TKT-4432", holderName: "Emma Johnson", eventName: "TechConf 2026", minutesAgo: 8, status: "valid" as ScanStatus, gate: "Gate A" },
  { id: "s3", ticketId: "TKT-9901", holderName: "Unknown", eventName: "TechConf 2026", minutesAgo: 15, status: "invalid" as ScanStatus, gate: "Gate A" },
  { id: "s4", ticketId: "TKT-3310", holderName: "Lily Zhang", eventName: "TechConf 2026", minutesAgo: 22, status: "already_used" as ScanStatus, gate: "Gate B" },
  { id: "s5", ticketId: "TKT-7724", holderName: "Carlos Rivera", eventName: "TechConf 2026", minutesAgo: 35, status: "valid" as ScanStatus, gate: "Gate A" },
  { id: "s6", ticketId: "TKT-5519", holderName: "Priya Sharma", eventName: "TechConf 2026", minutesAgo: 48, status: "valid" as ScanStatus, gate: "Gate C" },
];

function VouchLogo() {
  return <div className="organizer-dashboard__logo">
    <svg viewBox="0 0 52 52" aria-hidden="true">
      <defs><linearGradient id="vouch-gradient" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stopColor="#00CFFF" /><stop offset="100%" stopColor="#1060D0" /></linearGradient></defs>
      <path d="M 22.54,6 Q 26,4 29.46,6 L 41.59,13 Q 45.05,15 45.05,19 L 45.05,33 Q 45.05,37 41.59,39 L 29.46,46 Q 26,48 22.54,46 L 10.41,39 Q 6.95,37 6.95,33 L 6.95,19 Q 6.95,15 10.41,13 Z" fill="url(#vouch-gradient)" />
      <path d="M 14.5,27 L 22,34.5 L 38,17.5" stroke="#0A1628" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </svg><span className="organizer-dashboard__logo-text">Vouch</span>
  </div>;
}

export function Current() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const totalTickets = events.reduce((acc, event) => acc + event.ticketsSold, 0);
  const totalValidated = events.reduce((acc, event) => acc + event.ticketsValidated, 0);
  const activeValidators = validators.filter((validator) => validator.active).length;
  const activeEvents = events.filter((event) => event.status === "active").length;
  const validationRate = Math.round((totalValidated / totalTickets) * 100);
  const statusColors = { active: { bg: "#DCFCE7", text: "#15803D" }, upcoming: { bg: "#EFF6FF", text: "#1D4ED8" }, completed: { bg: "var(--muted)", text: "var(--muted-foreground)" } };
  const scanStatusColor: Record<ScanStatus, string> = { valid: "var(--success)", invalid: "var(--destructive)", already_used: "var(--warning)" };

  return <main className={`organizer-dashboard${theme === "dark" ? " is-dark" : ""}`}>
    <header className="organizer-dashboard__header">
      <VouchLogo />
      <div className="organizer-dashboard__header-center"><div className="organizer-dashboard__online-badge"><span className="organizer-dashboard__online-dot" />Online</div></div>
      <div className="organizer-dashboard__header-actions">
        <button className="organizer-dashboard__icon-button" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label="Toggle theme">{theme === "light" ? <Moon size={18} /> : <Sun size={18} />}</button>
        <button className="organizer-dashboard__icon-button" onClick={() => undefined} aria-label="Log out"><LogOut size={17} /></button>
      </div>
    </header>
    <div className="organizer-dashboard__content">
      <h1 className="organizer-dashboard__greeting">Welcome back</h1><p className="organizer-dashboard__greeting-sub">Here&apos;s your event overview for today</p>
      <div className="organizer-dashboard__stats-grid">
        <Stat icon={<Calendar size={16} />} iconBg="#EFF6FF" iconColor="var(--secondary)" value={events.length} label="Total Events" />
        <Stat icon={<Users size={16} />} iconBg="#F0FDF4" iconColor="var(--success)" value={activeValidators} label="Active Validators" />
        <Stat icon={<Ticket size={16} />} iconBg="#FFF7ED" iconColor="var(--warning)" value={totalValidated} label="Validated Today" />
        <Stat icon={<Zap size={16} />} iconBg="#F5F3FF" iconColor="#7C3AED" value={activeEvents} label="Live Events" />
      </div>
      <h2 className="organizer-dashboard__section-title">Validation Progress</h2>
      <div className="organizer-dashboard__progress-card"><div className="organizer-dashboard__progress-header"><span className="organizer-dashboard__progress-label">Overall Rate</span><span className="organizer-dashboard__progress-pct">{validationRate}%</span></div><div className="organizer-dashboard__progress-bar"><div className="organizer-dashboard__progress-fill" style={{ width: `${validationRate}%` }} /></div><p className="organizer-dashboard__progress-sub">{totalValidated.toLocaleString()} of {totalTickets.toLocaleString()} tickets validated</p></div>
      <h2 className="organizer-dashboard__section-title">Active Events</h2>
      {events.filter((event) => event.status !== "completed").map((event) => {
        const status = statusColors[event.status];
        const pct = Math.round((event.ticketsValidated / event.ticketsSold) * 100);
        return <div className="organizer-dashboard__event-card" key={event.id}><span className="organizer-dashboard__event-dot" style={{ backgroundColor: event.status === "active" ? "var(--success)" : "var(--secondary)" }} /><div className="organizer-dashboard__event-info"><div className="organizer-dashboard__event-name">{event.name}</div><div className="organizer-dashboard__event-meta">{event.venue} · {pct}% validated</div></div><span className="organizer-dashboard__event-badge" style={{ backgroundColor: status.bg, color: status.text }}>{event.status}</span></div>;
      })}
      <h2 className="organizer-dashboard__section-title organizer-dashboard__section-title--scans">Recent Scans</h2>
      <div className="organizer-dashboard__progress-card organizer-dashboard__scans-card">
        {scanHistory.slice(0, 3).map((scan) => <div className="organizer-dashboard__scan-row" key={scan.id}><span className="organizer-dashboard__scan-dot" style={{ backgroundColor: scanStatusColor[scan.status] }} /><div className="organizer-dashboard__scan-info"><div className="organizer-dashboard__scan-holder">{scan.holderName}</div><div className="organizer-dashboard__scan-meta">{scan.ticketId} · {scan.gate}</div></div><span className="organizer-dashboard__scan-time">{scan.minutesAgo}m ago</span></div>)}
        <button className="organizer-dashboard__view-all" onClick={() => undefined}>View all activity <ArrowRight size={12} /></button>
      </div>
    </div>
  </main>;
}

function Stat({ icon, iconBg, iconColor, value, label }: { icon: React.ReactNode; iconBg: string; iconColor: string; value: number; label: string }) {
  return <div className="organizer-dashboard__stat-card"><div className="organizer-dashboard__stat-icon" style={{ backgroundColor: iconBg, color: iconColor }}>{icon}</div><div className="organizer-dashboard__stat-value">{value}</div><div className="organizer-dashboard__stat-label">{label}</div></div>;
}