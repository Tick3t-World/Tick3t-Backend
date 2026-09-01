
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, UserPlus, Mail, MapPin, Clock, Activity } from "lucide-react";
import { useEvent } from "@/contexts/EventContext";
import { EventStaff } from "@/types/event";

export const StaffManagement = () => {
  const { eventStaff, currentEvent, addStaffMember } = useEvent();
  const [showAddForm, setShowAddForm] = useState(false);
  const [newStaff, setNewStaff] = useState({
    name: "",
    email: "",
    role: "validator" as "admin" | "supervisor" | "validator",
    gateAssignment: ""
  });

  const handleAddStaff = () => {
    if (!currentEvent) return;
    
    const staff: EventStaff = {
      id: `staff_${Date.now()}`,
      eventId: currentEvent.id,
      userId: `user_${Date.now()}`,
      name: newStaff.name,
      email: newStaff.email,
      role: newStaff.role,
      gateAssignment: newStaff.gateAssignment,
      status: "active",
      joinedAt: new Date().toISOString(),
      lastActivity: new Date().toISOString(),
      scanCount: 0
    };

    addStaffMember(staff);
    setNewStaff({ name: "", email: "", role: "validator", gateAssignment: "" });
    setShowAddForm(false);
  };

  const getRoleColor = (role: string) => {
    switch (role) {
      case "admin": return "destructive";
      case "supervisor": return "default";
      default: return "secondary";
    }
  };

  const getStatusColor = (status: string) => {
    return status === "active" ? "default" : "secondary";
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold">Staff Management</h2>
          <p className="text-gray-500 dark:text-gray-400">
            Manage validators and supervisors for {currentEvent?.name}
          </p>
        </div>
        <Button onClick={() => setShowAddForm(!showAddForm)} className="flex items-center space-x-2">
          <Plus className="w-4 h-4" />
          <span>Add Validator</span>
        </Button>
      </div>

      {showAddForm && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center space-x-2">
              <UserPlus className="w-5 h-5" />
              <span>Add New Validator</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="name">Full Name</Label>
                <Input
                  id="name"
                  value={newStaff.name}
                  onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })}
                  placeholder="Enter full name"
                />
              </div>
              <div>
                <Label htmlFor="email">Email Address</Label>
                <Input
                  id="email"
                  type="email"
                  value={newStaff.email}
                  onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                  placeholder="Enter email address"
                />
              </div>
              <div>
                <Label htmlFor="role">Role</Label>
                <Select value={newStaff.role} onValueChange={(value) => setNewStaff({ ...newStaff, role: value as any })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="validator">Validator</SelectItem>
                    <SelectItem value="supervisor">Supervisor</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="gate">Gate Assignment</Label>
                <Input
                  id="gate"
                  value={newStaff.gateAssignment}
                  onChange={(e) => setNewStaff({ ...newStaff, gateAssignment: e.target.value })}
                  placeholder="e.g., Gate A, Main Entrance"
                />
              </div>
            </div>
            <div className="flex space-x-2">
              <Button onClick={handleAddStaff} disabled={!newStaff.name || !newStaff.email}>
                Add Validator
              </Button>
              <Button variant="outline" onClick={() => setShowAddForm(false)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Current Staff ({eventStaff.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {eventStaff.map((staff) => (
              <div key={staff.id} className="border rounded-lg p-4 dark:border-gray-700">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center space-x-3">
                    <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900 rounded-full flex items-center justify-center">
                      <span className="text-blue-600 dark:text-blue-400 font-medium">
                        {staff.name.charAt(0)}
                      </span>
                    </div>
                    <div>
                      <h3 className="font-medium">{staff.name}</h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400 flex items-center">
                        <Mail className="w-3 h-3 mr-1" />
                        {staff.email}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center space-x-2">
                    <Badge variant={getRoleColor(staff.role)}>
                      {staff.role}
                    </Badge>
                    <Badge variant={getStatusColor(staff.status)}>
                      {staff.status}
                    </Badge>
                  </div>
                </div>
                
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                  <div className="flex items-center">
                    <MapPin className="w-4 h-4 mr-2 text-gray-400" />
                    <div>
                      <p className="text-gray-500 dark:text-gray-400">Assignment</p>
                      <p className="font-medium">{staff.gateAssignment || "Unassigned"}</p>
                    </div>
                  </div>
                  <div className="flex items-center">
                    <Activity className="w-4 h-4 mr-2 text-gray-400" />
                    <div>
                      <p className="text-gray-500 dark:text-gray-400">Scans</p>
                      <p className="font-medium">{staff.scanCount}</p>
                    </div>
                  </div>
                  <div className="flex items-center">
                    <Clock className="w-4 h-4 mr-2 text-gray-400" />
                    <div>
                      <p className="text-gray-500 dark:text-gray-400">Joined</p>
                      <p className="font-medium">
                        {new Date(staff.joinedAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center">
                    <Clock className="w-4 h-4 mr-2 text-gray-400" />
                    <div>
                      <p className="text-gray-500 dark:text-gray-400">Last Active</p>
                      <p className="font-medium">
                        {new Date(staff.lastActivity).toLocaleTimeString()}
                      </p>
                    </div>
                  </div>
                </div>
                
                <div className="mt-3 flex space-x-2">
                  <Button size="sm" variant="outline">Edit</Button>
                  <Button size="sm" variant="outline">Send Invite</Button>
                  {staff.status === "active" ? (
                    <Button size="sm" variant="outline">Deactivate</Button>
                  ) : (
                    <Button size="sm" variant="outline">Activate</Button>
                  )}
                </div>
              </div>
            ))}
            
            {eventStaff.length === 0 && (
              <div className="text-center py-8">
                <UserPlus className="w-12 h-12 text-gray-400 mx-auto mb-4" />
                <p className="text-gray-500 dark:text-gray-400">No staff members added yet</p>
                <p className="text-sm text-gray-400 dark:text-gray-500">
                  Add validators to help manage ticket scanning
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
