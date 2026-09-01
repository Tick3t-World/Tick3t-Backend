
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Users, CheckCircle, XCircle, AlertTriangle, TrendingUp } from "lucide-react";
import { useEvent } from "@/contexts/EventContext";

export const AttendanceStats = () => {
  const { stats } = useEvent();
  const recentScans = stats.recentScans ?? [];

  return (
    <div className="space-y-6">
      {/* Overview Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <Users className="w-5 h-5 text-blue-600" />
              <div>
                <p className="text-sm text-gray-500">Total Scans</p>
                <p className="text-xl font-bold">{stats.totalScans}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <CheckCircle className="w-5 h-5 text-green-600" />
              <div>
                <p className="text-sm text-gray-500">Valid</p>
                <p className="text-xl font-bold text-green-600">{stats.validTickets}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <XCircle className="w-5 h-5 text-red-600" />
              <div>
                <p className="text-sm text-gray-500">Invalid</p>
                <p className="text-xl font-bold text-red-600">{stats.invalidTickets}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <AlertTriangle className="w-5 h-5 text-yellow-600" />
              <div>
                <p className="text-sm text-gray-500">Flagged</p>
                <p className="text-xl font-bold text-yellow-600">{stats.suspiciousTickets}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Attendance Progress */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center space-x-2">
            <TrendingUp className="w-5 h-5" />
            <span>Event Attendance</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex justify-between items-center">
            <span className="text-sm text-gray-500">Current Attendance</span>
            <span className="font-semibold">{stats.validTickets} / {stats.capacity}</span>
          </div>
          <Progress value={stats.attendanceRate} className="h-3" />
          <p className="text-sm text-gray-600">
            {stats.attendanceRate}% capacity reached
          </p>
        </CardContent>
      </Card>

      {/* Recent Scans */}
      <Card>
        <CardHeader>
          <CardTitle>Recent Scans</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {recentScans.map((scan) => (
              <div key={scan.id} className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-800 rounded-lg">
                <div className="flex items-center space-x-3">
                  <span className="text-sm font-mono text-gray-500">
                    {new Date(scan.createdAt).toLocaleTimeString()}
                  </span>
                  <Badge 
                    variant={
                        scan.result === "valid" ? "default" :
                        scan.result === "suspicious" ? "secondary" : "destructive"
                    }
                  >
                    {scan.result}
                  </Badge>
                </div>
                <div className="text-sm text-gray-600">
                  {scan.result === "valid"
                    ? (scan.ticket?.seatInfo ? `Seat ${scan.ticket.seatInfo}` : "Entry approved")
                    : scan.reason}
                </div>
              </div>
            ))}
            {recentScans.length === 0 && (
              <p className="text-center text-sm text-muted-foreground py-6">No tickets have been scanned yet.</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
