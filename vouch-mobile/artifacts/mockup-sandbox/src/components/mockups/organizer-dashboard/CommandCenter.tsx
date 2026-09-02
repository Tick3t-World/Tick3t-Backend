import { useState, type ReactNode } from "react";
import {
  BarChart3,
  Calendar,
  Check,
  LogOut,
  Moon,
  ScanLine,
  Sun,
  Ticket,
  TriangleAlert,
  Users,
  X,
} from "lucide-react";

import "./_group.css";

type ScanStatus = "valid" | "invalid" | "already_used";

const events = [
  { id: "evt1", name: "TechConf 2026", date: "2026-05-15", venue: "Convention Center, Hall A", ticketsSold: 500, ticketsValidated: 342, status: "active" },
  { id: "evt2", name: "Music Festival", date: "2026-06-20", venue: "City Park Main Stage", ticketsSold: 2000, ticketsValidated: 0, status: "upcoming" },
  { id: "evt3", name: "Business Summit", date: "2026-04-28", venue: "Hotel Grand Ballroom", ticketsSold: 300, ticketsValidated: 298, status: "completed" },
  { id: "evt4", name: "Art Exhibition", date: "2026-07-10", venue: "City Gallery", ticketsSold: 150, ticketsValidated: 0, status: "upcoming" },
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
    <svg viewBox="0 0 52 52" aria-hidden="true"><defs><linearGradient id="command-center-vouch-gradient" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stopColor="#00CFFF" /><stop offset="100%" stopColor="#1060D0" /></linearGradient></defs><path d="M 22.54,6 Q 26,4 29.46,6 L 41.59,13 Q 45.05,15 45.05,19 L 45.05,33 Q 45.05,37 41.59,39 L 29.46,46 Q 26,48 22.54,46 L 10.41,39 Q 6.95,37 6.95,33 L 6.95,19 Q 6.95,15 10.41,13 Z" fill="url(#command-center-vouch-gradient)" /><path d="M 14.5,27 L 22,34.5 L 38,17.5" stroke="#0A1628" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" fill="none" /></svg>
    <span className="organizer-dashboard__logo-text">Vouch</span>
  </div>;
}

export function CommandCenter() {
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const activeValidators = validators.filter((validator) => validator.active).length;
  const activeEvents = events.filter((event) => event.status === "active");
  const displayEvents = activeEvents.length > 0 ? activeEvents : events.filter((event) => event.status !== "completed");
  const totalTickets = displayEvents.reduce((total, event) => total + event.ticketsSold, 0);
  const totalValidated = displayEvents.reduce((total, event) => total + event.ticketsValidated, 0);
  const validationRate = totalTickets > 0 ? Math.round((totalValidated / totalTickets) * 100) : 0;
  const scanVisuals = {
    valid: { color: "var(--success)", bg: "color-mix(in srgb, var(--success) 15%, transparent)", icon: Check },
    invalid: { color: "var(--destructive)", bg: "color-mix(in srgb, var(--destructive) 15%, transparent)", icon: X },
    already_used: { color: "var(--warning)", bg: "color-mix(in srgb, var(--warning) 15%, transparent)", icon: TriangleAlert },
  };

  return <main className={`organizer-dashboard${theme === "dark" ? " is-dark" : ""}`}>
    <header className="organizer-dashboard__header">
      <VouchLogo />
      <div className="organizer-dashboard__header-center"><div className="organizer-dashboard__online-badge organizer-dashboard__command-online"><span className="organizer-dashboard__online-dot" />System Online</div></div>
      <div className="organizer-dashboard__header-actions">
        <button className="organizer-dashboard__icon-button organizer-dashboard__command-icon-button" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label="Toggle theme">{theme === "light" ? <Moon size={18} /> : <Sun size={18} />}</button>
        <button className="organizer-dashboard__icon-button organizer-dashboard__command-icon-button" onClick={() => undefined} aria-label="Log out"><LogOut size={18} /></button>
      </div>
    </header>
    <div className="organizer-dashboard__command-content">
      <section className="organizer-dashboard__hero-card">
        <div className="organizer-dashboard__hero-header"><div className="organizer-dashboard__live-badge"><span className="organizer-dashboard__live-dot" />LIVE</div><div className="organizer-dashboard__hero-event">{activeEvents.map((event) => event.name).join(", ")}</div></div>
        <div className="organizer-dashboard__hero-main"><div className="organizer-dashboard__hero-rate">{validationRate}%</div><div className="organizer-dashboard__hero-subtitle">Attendance Rate</div></div>
        <div className="organizer-dashboard__hero-progress"><div className="organizer-dashboard__hero-progress-fill" style={{ width: `${validationRate}%` }} /></div>
        <div className="organizer-dashboard__hero-footer"><Metric value={totalValidated.toLocaleString()} label="Scanned" /><span className="organizer-dashboard__hero-divider" /><Metric value={(totalTickets - totalValidated).toLocaleString()} label="Remaining" /><span className="organizer-dashboard__hero-divider" /><Metric value={String(activeValidators)} label="Validators" /></div>
      </section>
      <nav className="organizer-dashboard__quick-actions" aria-label="Quick actions">
        <Action icon={<ScanLine size={24} />} label="Scan" /><Action icon={<Calendar size={24} />} label="Events" /><Action icon={<Users size={24} />} label="Team" /><Action icon={<BarChart3 size={24} />} label="Activity" />
      </nav>
      <section className="organizer-dashboard__command-section">
        <div className="organizer-dashboard__command-section-header"><h2 className="organizer-dashboard__command-section-title">Event Breakdown</h2></div>
        {displayEvents.map((event) => { const pct = Math.round((event.ticketsValidated / event.ticketsSold) * 100); return <div className="organizer-dashboard__breakdown-card" key={event.id}><div className="organizer-dashboard__breakdown-icon"><Ticket size={20} /></div><div className="organizer-dashboard__breakdown-info"><div className="organizer-dashboard__breakdown-name">{event.name}</div><div className="organizer-dashboard__breakdown-venue">{event.venue}</div></div><div className="organizer-dashboard__breakdown-stats"><div className="organizer-dashboard__breakdown-pct">{pct}%</div><div className="organizer-dashboard__breakdown-fraction">{event.ticketsValidated}/{event.ticketsSold}</div></div></div>; })}
      </section>
      <section className="organizer-dashboard__command-section">
        <div className="organizer-dashboard__command-section-header"><h2 className="organizer-dashboard__command-section-title">Live Activity</h2><button className="organizer-dashboard__see-all" onClick={() => undefined}>See all</button></div>
        <div className="organizer-dashboard__activity-card">{scanHistory.slice(0, 4).map((scan) => { const visual = scanVisuals[scan.status]; const Icon = visual.icon; return <div className="organizer-dashboard__activity-row" key={scan.id}><div className="organizer-dashboard__activity-icon" style={{ color: visual.color, background: visual.bg }}><Icon size={20} /></div><div className="organizer-dashboard__activity-info"><div className="organizer-dashboard__activity-holder">{scan.holderName}</div><div className="organizer-dashboard__activity-meta">{scan.ticketId} · {scan.gate}</div></div><div className="organizer-dashboard__activity-time">{scan.minutesAgo}m ago</div></div>; })}</div>
      </section>
    </div>
  </main>;
}

function Metric({ value, label }: { value: string; label: string }) {
  return <div className="organizer-dashboard__hero-footer-item"><div className="organizer-dashboard__hero-footer-value">{value}</div><div className="organizer-dashboard__hero-footer-label">{label}</div></div>;
}

function Action({ icon, label }: { icon: ReactNode; label: string }) {
  return <button className="organizer-dashboard__quick-action" onClick={() => undefined}><span className="organizer-dashboard__quick-action-icon">{icon}</span><span className="organizer-dashboard__quick-action-label">{label}</span></button>;
}