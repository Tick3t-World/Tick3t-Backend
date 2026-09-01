
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { QrCode, Users, MapPin, Calendar, Scan } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useEvent } from "@/contexts/EventContext";
import { Event } from "@/types/event";

export const EventJoin = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { setCurrentEvent } = useEvent();
  const [eventCode, setEventCode] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [previewEvent, setPreviewEvent] = useState<Event | null>(null);

  const handleCodeChange = (value: string) => {
    setEventCode(value.toUpperCase());
    
    // Simulate event lookup
    if (value.length === 6) {
      const mockEvent: Event = {
        id: "event_001",
        name: "Web3 Conference 2024",
        description: "The future of blockchain technology",
        date: "2024-02-15",
        location: "Convention Center, San Francisco",
        eventCode: value.toUpperCase(),
        capacity: 1500,
        organizerId: "org_001",
        organizerName: "TechEvents Inc",
        status: "active",
        createdAt: "2024-01-01",
        settings: {
          allowOfflineMode: true,
          requireDoubleVerification: false,
          autoFlagSuspicious: true
        }
      };
      setPreviewEvent(mockEvent);
    } else {
      setPreviewEvent(null);
    }
  };

  const handleJoinEvent = async () => {
    if (!previewEvent) return;
    
    setIsLoading(true);
    
    // Simulate joining event
    setTimeout(() => {
      setIsLoading(false);
      setCurrentEvent(previewEvent);
      toast({
        title: "Successfully joined event!",
        description: `You're now part of the ${previewEvent.name} validation team.`,
      });
      navigate("/dashboard");
    }, 1500);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center space-y-4">
          <div className="mx-auto w-16 h-16 bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl flex items-center justify-center">
            <QrCode className="w-8 h-8 text-white" />
          </div>
          <div>
            <CardTitle className="text-2xl font-bold">Join Event Team</CardTitle>
            <p className="text-gray-600 mt-2">Enter your event code to join as validator</p>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <Label htmlFor="eventCode">Event Code</Label>
            <Input
              id="eventCode"
              type="text"
              placeholder="ABC123"
              value={eventCode}
              onChange={(e) => handleCodeChange(e.target.value)}
              maxLength={6}
              className="text-center text-lg font-mono tracking-wider"
            />
            <p className="text-xs text-gray-500 text-center">
              Get this code from your event organizer
            </p>
          </div>

          {previewEvent && (
            <Card className="border-2 border-green-200 bg-green-50">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-green-800">{previewEvent.name}</h3>
                  <Badge variant="default" className="bg-green-600">
                    {previewEvent.status}
                  </Badge>
                </div>
                
                <div className="space-y-2 text-sm text-green-700">
                  <div className="flex items-center space-x-2">
                    <Calendar className="w-4 h-4" />
                    <span>{previewEvent.date}</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <MapPin className="w-4 h-4" />
                    <span>{previewEvent.location}</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <Users className="w-4 h-4" />
                    <span>Capacity: {previewEvent.capacity}</span>
                  </div>
                </div>

                <p className="text-xs text-green-600">
                  Organized by {previewEvent.organizerName}
                </p>
              </CardContent>
            </Card>
          )}

          <Button 
            onClick={handleJoinEvent}
            disabled={!previewEvent || isLoading}
            className="w-full"
          >
            {isLoading ? (
              "Joining Event..."
            ) : (
              <>
                <Scan className="w-4 h-4 mr-2" />
                Join as Validator
              </>
            )}
          </Button>

          <div className="text-center">
            <p className="text-sm text-gray-600">
              Don't have an event code? Contact your event organizer.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
