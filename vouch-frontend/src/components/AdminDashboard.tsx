import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Download, Search, Flag, Users, Activity, Shield } from "lucide-react";
import { StaffManagement } from "./StaffManagement";

export const AdminDashboard = () => {
  const [searchTerm, setSearchTerm] = useState("");

  const flaggedTickets = [
    {
      id: "tick3t_suspicious_001",
      reason: "Multiple scan attempts",
      lastScan: "14:25",
      scanCount: 5,
      location: "Gate A",
      priority: "high"
    },
    {
      id: "tick3t_suspicious_002", 
      reason: "Ownership verification failed",
      lastScan: "14:18",
      scanCount: 2,
      location: "Gate B",
      priority: "medium"
    },
    {
      id: "tick3t_suspicious_003",
      reason: "Blockchain mismatch",
      lastScan: "14:10",
      scanCount: 1,
      location: "Gate C",
      priority: "low"
    }
  ];

  const staffActivity = [
    { name: "John Smith", gate: "Gate A", scans: 156, lastActive: "14:35" },
    { name: "Sarah Connor", gate: "Gate B", scans: 142, lastActive: "14:34" },
    { name: "Mike Johnson", gate: "Gate C", scans: 98, lastActive: "14:33" },
    { name: "Lisa Wong", gate: "Gate D", scans: 89, lastActive: "14:30" }
  ];

  const handleExportReport = () => {
    // Simulate report export
    console.log("Exporting attendance report...");
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">Admin Dashboard</h2>
        <Button onClick={handleExportReport} className="flex items-center space-x-2">
          <Download className="w-4 h-4" />
          <span>Export Report</span>
        </Button>
      </div>

      <Tabs defaultValue="staff" className="w-full">
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="staff" className="flex items-center space-x-2">
            <Users className="w-4 h-4" />
            <span>Staff</span>
          </TabsTrigger>
          <TabsTrigger value="flagged" className="flex items-center space-x-2">
            <Flag className="w-4 h-4" />
            <span>Flagged</span>
          </TabsTrigger>
          <TabsTrigger value="activity" className="flex items-center space-x-2">
            <Activity className="w-4 h-4" />
            <span>Activity</span>
          </TabsTrigger>
          <TabsTrigger value="security" className="flex items-center space-x-2">
            <Shield className="w-4 h-4" />
            <span>Security</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="staff" className="space-y-4">
          <StaffManagement />
        </TabsContent>

        <TabsContent value="flagged" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                <span>Flagged Tickets ({flaggedTickets.length})</span>
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
                  <Input
                    placeholder="Search tickets..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-10 w-64"
                  />
                </div>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {flaggedTickets.map((ticket) => (
                  <div key={ticket.id} className="border rounded-lg p-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-mono text-sm">{ticket.id}</span>
                      <Badge 
                        variant={
                          ticket.priority === "high" ? "destructive" : 
                          ticket.priority === "medium" ? "secondary" : "outline"
                        }
                      >
                        {ticket.priority} priority
                      </Badge>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                      <div>
                        <p className="text-gray-500">Reason</p>
                        <p className="font-medium">{ticket.reason}</p>
                      </div>
                      <div>
                        <p className="text-gray-500">Last Scan</p>
                        <p className="font-medium">{ticket.lastScan}</p>
                      </div>
                      <div>
                        <p className="text-gray-500">Scan Count</p>
                        <p className="font-medium">{ticket.scanCount}</p>
                      </div>
                      <div>
                        <p className="text-gray-500">Location</p>
                        <p className="font-medium">{ticket.location}</p>
                      </div>
                    </div>
                    <div className="mt-3 flex space-x-2">
                      <Button size="sm" variant="outline">Investigate</Button>
                      <Button size="sm" variant="outline">Block Ticket</Button>
                      <Button size="sm" variant="outline">Clear Flag</Button>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="activity" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center space-x-2">
                <Activity className="w-5 h-5" />
                <span>Staff Activity Monitor</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {staffActivity.map((staff, index) => (
                  <div key={index} className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
                    <div className="flex items-center space-x-3">
                      <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900 rounded-full flex items-center justify-center">
                        <Users className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                      </div>
                      <div>
                        <p className="font-medium">{staff.name}</p>
                        <p className="text-sm text-gray-500 dark:text-gray-400">{staff.gate}</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="font-medium">{staff.scans} scans</p>
                      <p className="text-sm text-gray-500 dark:text-gray-400">Active {staff.lastActive}</p>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="security" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center space-x-2">
                <Shield className="w-5 h-5" />
                <span>Security Settings</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Blockchain Verification</p>
                  <p className="text-sm text-gray-500 dark:text-gray-400">Verify ticket ownership on blockchain</p>
                </div>
                <Badge variant="default">Enabled</Badge>
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Offline Mode</p>
                  <p className="text-sm text-gray-500 dark:text-gray-400">Allow scanning when offline</p>
                </div>
                <Badge variant="default">Enabled</Badge>
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Auto-flag Suspicious Activity</p>
                  <p className="text-sm text-gray-500 dark:text-gray-400">Automatically flag suspicious scan patterns</p>
                </div>
                <Badge variant="default">Enabled</Badge>
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium">Real-time Sync</p>
                  <p className="text-sm text-gray-500 dark:text-gray-400">Sync scan results immediately</p>
                </div>
                <Badge variant="default">Enabled</Badge>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};
