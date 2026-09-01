import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, UserPlus, Mail, MapPin, Clock, Activity, Trash2 } from "lucide-react";
import { useEvent } from "@/contexts/EventContext";
import { validators } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";

export const StaffManagement = () => {
  const { eventStaff, currentEvent, refreshEventData } = useEvent();
  const { toast } = useToast();
  const [showAddForm, setShowAddForm] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [newStaff, setNewStaff] = useState({
    email: "",
    role: "validator" as "admin" | "supervisor" | "validator",
    gateAssignment: "",
  });

  const handleAddStaff = async () => {
    if (!currentEvent || !newStaff.email.trim()) return;
    setIsSaving(true);
    try {
      await validators.add(currentEvent.id, {
        email: newStaff.email.trim(),
        role: newStaff.role,
        gateAssignment: newStaff.gateAssignment.trim() || undefined,
      });
      await refreshEventData();
      setNewStaff({ email: "", role: "validator", gateAssignment: "" });
      setShowAddForm(false);
      toast({ title: "Validator added", description: "The team member can now access this event." });
    } catch (error: any) {
      toast({
        title: "Could not add validator",
        description: error?.message ?? "Please try again",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveStaff = async (staffId: string, staffName: string) => {
    if (!currentEvent || !window.confirm(`Remove ${staffName} from this event?`)) return;
    setRemovingId(staffId);
    try {
      await validators.remove(currentEvent.id, staffId);
      await refreshEventData();
      toast({ title: "Validator removed", description: `${staffName} no longer has active access.` });
    } catch (error: any) {
      toast({
        title: "Could not remove validator",
        description: error?.message ?? "Please try again",
        variant: "destructive",
      });
    } finally {
      setRemovingId(null);
    }
  };

  const getRoleColor = (role: string) => {
    if (role === "admin") return "destructive";
    if (role === "supervisor") return "default";
    return "secondary";
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold">Staff Management</h2>
          <p className="text-gray-500 dark:text-gray-400">
            Manage validators and supervisors for {currentEvent?.name}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            Validators must already have a Tick3t account with the email you add.
          </p>
        </div>
        <Button onClick={() => setShowAddForm((visible) => !visible)} className="flex items-center space-x-2">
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <Label htmlFor="email">Email Address</Label>
                <Input
                  id="email"
                  type="email"
                  value={newStaff.email}
                  onChange={(event) => setNewStaff({ ...newStaff, email: event.target.value })}
                  placeholder="validator@example.com"
                />
              </div>
              <div>
                <Label htmlFor="role">Role</Label>
                <Select
                  value={newStaff.role}
                  onValueChange={(value) => setNewStaff({ ...newStaff, role: value as typeof newStaff.role })}
                >
                  <SelectTrigger id="role"><SelectValue /></SelectTrigger>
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
                  onChange={(event) => setNewStaff({ ...newStaff, gateAssignment: event.target.value })}
                  placeholder="e.g. Gate A"
                />
              </div>
            </div>
            <div className="flex space-x-2">
              <Button onClick={handleAddStaff} disabled={isSaving || !newStaff.email.trim()}>
                {isSaving ? "Adding…" : "Add Validator"}
              </Button>
              <Button variant="outline" onClick={() => setShowAddForm(false)}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Current Staff ({eventStaff.length})</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-4">
            {eventStaff.map((staff) => (
              <div key={staff.id} className="border rounded-lg p-4 dark:border-gray-700">
                <div className="flex items-center justify-between gap-4 mb-3">
                  <div className="flex items-center space-x-3 min-w-0">
                    <div className="w-10 h-10 shrink-0 bg-blue-100 dark:bg-blue-900 rounded-full flex items-center justify-center">
                      <span className="text-blue-600 dark:text-blue-400 font-medium">{staff.name.charAt(0)}</span>
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-medium truncate">{staff.name}</h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400 flex items-center truncate">
                        <Mail className="w-3 h-3 mr-1 shrink-0" />{staff.email}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center space-x-2">
                    <Badge variant={getRoleColor(staff.role)}>{staff.role}</Badge>
                    <Badge variant={staff.status === "active" ? "default" : "secondary"}>{staff.status}</Badge>
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                  <div className="flex items-center"><MapPin className="w-4 h-4 mr-2 text-gray-400" /><div><p className="text-gray-500">Assignment</p><p className="font-medium">{staff.gateAssignment || "Unassigned"}</p></div></div>
                  <div className="flex items-center"><Activity className="w-4 h-4 mr-2 text-gray-400" /><div><p className="text-gray-500">Scans</p><p className="font-medium">{staff.scanCount}</p></div></div>
                  <div className="flex items-center"><Clock className="w-4 h-4 mr-2 text-gray-400" /><div><p className="text-gray-500">Joined</p><p className="font-medium">{new Date(staff.joinedAt).toLocaleDateString()}</p></div></div>
                  <div className="flex items-center"><Clock className="w-4 h-4 mr-2 text-gray-400" /><div><p className="text-gray-500">Last Active</p><p className="font-medium">{new Date(staff.lastActivity).toLocaleTimeString()}</p></div></div>
                </div>

                <div className="mt-3">
                  {staff.status === "active" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleRemoveStaff(staff.id, staff.name)}
                      disabled={removingId === staff.id}
                    >
                      <Trash2 className="w-4 h-4 mr-2" />
                      {removingId === staff.id ? "Removing…" : "Remove"}
                    </Button>
                  )}
                </div>
              </div>
            ))}

            {eventStaff.length === 0 && (
              <div className="text-center py-8">
                <UserPlus className="w-12 h-12 text-gray-400 mx-auto mb-4" />
                <p className="text-gray-500">No staff members added yet</p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
};