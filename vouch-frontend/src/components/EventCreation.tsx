
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Calendar, MapPin, Users, Copy, Check } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

export const EventCreation = () => {
  const { toast } = useToast();
  const [eventData, setEventData] = useState({
    name: "",
    description: "",
    date: "",
    location: "",
    capacity: ""
  });
  const [createdEvent, setCreatedEvent] = useState<any>(null);
  const [isCopied, setIsCopied] = useState(false);

  const generateEventCode = () => {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
  };

  const handleCreateEvent = () => {
    const eventCode = generateEventCode();
    const newEvent = {
      ...eventData,
      eventCode,
      id: `event_${Date.now()}`,
      organizerId: "current_user",
      organizerName: "Event Organizer",
      status: "upcoming",
      createdAt: new Date().toISOString()
    };

    setCreatedEvent(newEvent);
    toast({
      title: "Event Created Successfully!",
      description: `Event code: ${eventCode} - Share this with your staff`,
    });
  };

  const copyEventCode = () => {
    if (createdEvent) {
      navigator.clipboard.writeText(createdEvent.eventCode);
      setIsCopied(true);
      toast({
        title: "Event Code Copied!",
        description: "Share this code with your validation staff",
      });
      setTimeout(() => setIsCopied(false), 2000);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Create New Event</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="eventName">Event Name</Label>
            <Input
              id="eventName"
              placeholder="Web3 Conference 2024"
              value={eventData.name}
              onChange={(e) => setEventData({...eventData, name: e.target.value})}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              placeholder="Brief description of your event"
              value={eventData.description}
              onChange={(e) => setEventData({...eventData, description: e.target.value})}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="date">Date</Label>
              <Input
                id="date"
                type="date"
                value={eventData.date}
                onChange={(e) => setEventData({...eventData, date: e.target.value})}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="capacity">Capacity</Label>
              <Input
                id="capacity"
                type="number"
                placeholder="1500"
                value={eventData.capacity}
                onChange={(e) => setEventData({...eventData, capacity: e.target.value})}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="location">Location</Label>
            <Input
              id="location"
              placeholder="Convention Center, San Francisco"
              value={eventData.location}
              onChange={(e) => setEventData({...eventData, location: e.target.value})}
            />
          </div>

          <Button 
            onClick={handleCreateEvent}
            className="w-full"
            disabled={!eventData.name || !eventData.date || !eventData.location}
          >
            Create Event
          </Button>
        </CardContent>
      </Card>

      {createdEvent && (
        <Card className="border-2 border-green-200 bg-green-50">
          <CardHeader>
            <CardTitle className="text-green-800">Event Created Successfully!</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-3">
              <div className="flex items-center space-x-2">
                <Calendar className="w-4 h-4 text-green-600" />
                <span className="font-medium">{createdEvent.name}</span>
              </div>
              <div className="flex items-center space-x-2">
                <MapPin className="w-4 h-4 text-green-600" />
                <span>{createdEvent.location}</span>
              </div>
              <div className="flex items-center space-x-2">
                <Users className="w-4 h-4 text-green-600" />
                <span>Capacity: {createdEvent.capacity}</span>
              </div>
            </div>

            <div className="bg-white p-4 rounded-lg border">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium text-gray-900">Event Code</p>
                  <p className="text-2xl font-mono font-bold text-blue-600">
                    {createdEvent.eventCode}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={copyEventCode}
                  className="flex items-center space-x-2"
                >
                  {isCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{isCopied ? "Copied!" : "Copy"}</span>
                </Button>
              </div>
            </div>

            <div className="bg-blue-50 p-3 rounded-lg">
              <p className="text-sm text-blue-800">
                <strong>Share this code with your validation staff</strong> so they can join your event team and start validating tickets.
              </p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};
