
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Users, Activity, Clock, MapPin, Wifi, WifiOff } from "lucide-react";
import { useEvent } from "@/contexts/EventContext";

export const TeamDashboard = () => {
  const { currentEvent, eventStaff, teamActivity } = useEvent();

  if (!currentEvent) return null;

  const activeStaff = eventStaff.filter(staff => staff.status === "active");
  const totalScans = eventStaff.reduce((sum, staff) => sum + staff.scanCount, 0);

  return (
    <div className="space-y-6">
      {/* Event Info */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span>{currentEvent.name}</span>
            <Badge variant="default">{currentEvent.status}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex items-center space-x-2 text-sm text-gray-600">
            <MapPin className="w-4 h-4" />
            <span>{currentEvent.location}</span>
          </div>
          <div className="flex items-center space-x-2 text-sm text-gray-600">
            <Users className="w-4 h-4" />
            <span>{activeStaff.length} active validators</span>
          </div>
        </CardContent>
      </Card>

      {/* Team Stats */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <Users className="w-5 h-5 text-blue-600" />
              <div>
                <p className="text-sm text-gray-500">Active Staff</p>
                <p className="text-xl font-bold">{activeStaff.length}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <Activity className="w-5 h-5 text-green-600" />
              <div>
                <p className="text-sm text-gray-500">Total Scans</p>
                <p className="text-xl font-bold">{totalScans}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <Clock className="w-5 h-5 text-purple-600" />
              <div>
                <p className="text-sm text-gray-500">Event Status</p>
                <p className="text-sm font-bold capitalize">{currentEvent.status}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Active Team Members */}
      <Card>
        <CardHeader>
          <CardTitle>Team Members</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {eventStaff.map((staff) => (
              <div key={staff.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <div className="flex items-center space-x-3">
                  <div className="w-10 h-10 bg-blue-100 rounded-full flex items-center justify-center">
                    <Users className="w-5 h-5 text-blue-600" />
                  </div>
                  <div>
                    <p className="font-medium">{staff.name}</p>
                    <div className="flex items-center space-x-2">
                      <Badge variant="outline" className="text-xs">
                        {staff.role}
                      </Badge>
                      {staff.gateAssignment && (
                        <span className="text-xs text-gray-500">{staff.gateAssignment}</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="flex items-center space-x-2">
                    {staff.status === "active" ? (
                      <Wifi className="w-4 h-4 text-green-500" />
                    ) : (
                      <WifiOff className="w-4 h-4 text-gray-400" />
                    )}
                    <Badge variant={staff.status === "active" ? "default" : "secondary"}>
                      {staff.status}
                    </Badge>
                  </div>
                  <p className="text-sm text-gray-500">{staff.scanCount} scans</p>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Recent Team Activity */}
      <Card>
        <CardHeader>
          <CardTitle>Recent Team Activity</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {teamActivity.slice(0, 5).map((activity, index) => (
              <div key={index} className="flex items-center justify-between p-2 border-l-2 border-blue-200 pl-4">
                <div>
                  <p className="font-medium">{activity.staffName}</p>
                  <p className="text-sm text-gray-600 capitalize">{activity.action}</p>
                </div>
                <span className="text-sm text-gray-500">
                  {new Date(activity.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))}
            {teamActivity.length === 0 && (
              <p className="text-gray-500 text-center py-4">No recent activity</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
