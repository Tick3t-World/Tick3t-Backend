
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { QrCode, Scan, Users, BarChart3, Settings, LogOut, Wifi, WifiOff, UserCheck, Plus } from "lucide-react";
import { EnhancedScannerInterface } from "@/components/EnhancedScannerInterface";
import { AttendanceStats } from "@/components/AttendanceStats";
import { AdminDashboard } from "@/components/AdminDashboard";
import { TeamDashboard } from "@/components/TeamDashboard";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useEvent } from "@/contexts/EventContext";

const Dashboard = () => {
  const navigate = useNavigate();
  const {
    currentEvent,
    events,
    user,
    userType,
    userRole,
    isLoading,
    selectEvent,
    logout,
  } = useEvent();
  const [isOnline, setIsOnline] = useState(true);
  const [activeTab, setActiveTab] = useState(() => new URLSearchParams(window.location.search).get("tab") ?? "scan");

  useEffect(() => {
    if (!isLoading && !user) navigate("/login");
  }, [isLoading, user, navigate]);

  useEffect(() => {
    const updateConnection = () => setIsOnline(navigator.onLine);
    updateConnection();
    window.addEventListener("online", updateConnection);
    window.addEventListener("offline", updateConnection);
    return () => {
      window.removeEventListener("online", updateConnection);
      window.removeEventListener("offline", updateConnection);
    };
  }, []);

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  if (isLoading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center text-muted-foreground">
        Loading your Vouch workspace…
      </div>
    );
  }

  const isOrganizer = userType === 'organizer';
  const canManageStaff = isOrganizer || userRole === 'admin';

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 dark:from-gray-900 dark:to-gray-800">
      {/* Enhanced Header */}
      <div className="bg-white dark:bg-gray-900 shadow-sm border-b dark:border-gray-700">
        <div className="max-w-4xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-4">
              <div className="flex-shrink-0">
                <img 
                  src="/lovable-uploads/4dce7ee9-7ef8-428e-b5aa-588a5e9a69a1.png" 
                  alt="Vouch Logo" 
                  className="h-10 w-auto dark:hidden"
                />
                <img 
                  src="/lovable-uploads/0c6b537f-7723-44cc-8b02-ec10c95f5f7b.png" 
                  alt="Vouch Logo" 
                  className="h-10 w-auto hidden dark:block"
                />
              </div>
              {currentEvent && (
                <div className="border-l border-gray-200 dark:border-gray-700 pl-4">
                  {isOrganizer && events.length > 1 ? (
                    <select
                      value={currentEvent.id}
                      onChange={(event) => selectEvent(event.target.value)}
                      className="max-w-[220px] bg-transparent text-sm font-medium text-gray-900 dark:text-gray-100 outline-none"
                      aria-label="Select event"
                    >
                      {events.map((event) => (
                        <option key={event.id} value={event.id}>{event.name}</option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-sm font-medium text-gray-900 dark:text-gray-100">{currentEvent.name}</p>
                  )}
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {isOrganizer ? `${events.length} event${events.length === 1 ? "" : "s"} connected` : "Assigned event"}
                  </p>
                </div>
              )}
            </div>
            
            <div className="flex items-center space-x-2">
              <Badge variant={isOnline ? "default" : "destructive"} className="flex items-center space-x-1">
                {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                <span>{isOnline ? "Online" : "Offline"}</span>
              </Badge>
              {currentEvent && (
                <Badge 
                  variant={isOrganizer ? "default" : "secondary"} 
                  className="flex items-center space-x-1"
                >
                  <UserCheck className="w-3 h-3" />
                  <span>{isOrganizer ? "Organizer" : "Validator"}</span>
                </Badge>
              )}
              <ThemeToggle />
              <Button variant="ghost" size="sm" onClick={handleLogout}>
                <LogOut className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-4xl mx-auto px-4 py-6">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <TabsList className={`grid w-full ${canManageStaff ? "grid-cols-5" : "grid-cols-4"} mb-6`}>
            <TabsTrigger value="scan" className="flex items-center space-x-2">
              <Scan className="w-4 h-4" />
              <span className="hidden sm:inline">Scan</span>
            </TabsTrigger>
            <TabsTrigger value="team" className="flex items-center space-x-2">
              <Users className="w-4 h-4" />
              <span className="hidden sm:inline">Team</span>
            </TabsTrigger>
            <TabsTrigger value="stats" className="flex items-center space-x-2">
              <BarChart3 className="w-4 h-4" />
              <span className="hidden sm:inline">Stats</span>
            </TabsTrigger>
            {canManageStaff && (
              <TabsTrigger value="admin" className="flex items-center space-x-2">
                <UserCheck className="w-4 h-4" />
                <span className="hidden sm:inline">Manage</span>
              </TabsTrigger>
            )}
            <TabsTrigger value="settings" className="flex items-center space-x-2">
              <Settings className="w-4 h-4" />
              <span className="hidden sm:inline">Settings</span>
            </TabsTrigger>
          </TabsList>

          {isOrganizer && events.length === 0 && (
            <Card className="mb-6">
              <CardContent className="py-10 text-center">
                <p className="font-medium">No events are available yet.</p>
                <p className="text-sm text-muted-foreground mt-1">
                  Create an event in the organizer dashboard before assigning validators.
                </p>
              </CardContent>
            </Card>
          )}

          {isOrganizer && events.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 mb-6">
              {events.map((event) => (
                <button
                  key={event.id}
                  type="button"
                  onClick={() => selectEvent(event.id)}
                  className={`text-left rounded-lg border p-4 transition-colors ${
                    currentEvent?.id === event.id
                      ? "border-blue-500 bg-blue-50 dark:bg-blue-950/30"
                      : "bg-card hover:border-blue-300"
                  }`}
                >
                  <p className="font-semibold truncate">{event.name}</p>
                  <p className="text-sm text-muted-foreground mt-1">{event.date} · {event.location}</p>
                  <div className="flex justify-between text-xs mt-3">
                    <span>{event.status}</span>
                    <span>{event.ticketsValidated ?? 0} / {event.ticketsSold ?? 0} checked in</span>
                  </div>
                </button>
              ))}
            </div>
          )}

          {currentEvent && <TabsContent value="scan" className="space-y-4">
            <EnhancedScannerInterface isOnline={isOnline} />
          </TabsContent>}

          {currentEvent && <TabsContent value="team" className="space-y-4">
            <TeamDashboard />
          </TabsContent>}

          {currentEvent && <TabsContent value="stats" className="space-y-4">
            <AttendanceStats />
          </TabsContent>}

          {canManageStaff && currentEvent && (
            <TabsContent value="admin" className="space-y-4">
              <AdminDashboard />
            </TabsContent>
          )}

          <TabsContent value="settings" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between">
                  <span>Account Settings</span>
                  <Badge variant={isOrganizer ? "default" : "secondary"}>
                    {isOrganizer ? "Event Organizer" : "Validator"}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between">
                  <span>Auto-sync when online</span>
                  <Badge>Enabled</Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span>Offline scan queue</span>
                  <Badge>Available</Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span>Theme</span>
                  <ThemeToggle />
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
};

export default Dashboard;
