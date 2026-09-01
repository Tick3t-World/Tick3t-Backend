
import { useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Scan, CheckCircle, XCircle, Camera, RefreshCw } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface ScannerInterfaceProps {
  isOnline: boolean;
}

export const ScannerInterface = ({ isOnline }: ScannerInterfaceProps) => {
  const { toast } = useToast();
  const [isScanning, setIsScanning] = useState(false);
  const [lastScanResult, setLastScanResult] = useState<any>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleScan = async () => {
    setIsScanning(true);
    
    // Simulate QR code scanning
    setTimeout(() => {
      const mockResults = [
        {
          id: "tick3t_001",
          status: "valid",
          owner: "0x742d35Cc6635C0532925a3b8D406B8649F1f8E45",
          event: "Web3 Conference 2024",
          seat: "A-15",
          blockchain: "Polygon"
        },
        {
          id: "tick3t_002", 
          status: "invalid",
          reason: "Already used",
          scannedAt: "2024-01-15 14:30:00"
        },
        {
          id: "tick3t_003",
          status: "suspicious",
          reason: "Ownership verification failed",
          flagged: true
        }
      ];

      const result = mockResults[Math.floor(Math.random() * mockResults.length)];
      setLastScanResult(result);
      setIsScanning(false);

      if (result.status === "valid") {
        toast({
          title: "✅ Valid Ticket",
          description: `Seat ${result.seat} - ${result.event}`,
        });
      } else {
        toast({
          title: "❌ Invalid Ticket",
          description: result.reason,
          variant: "destructive",
        });
      }
    }, 2000);
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      toast({
        title: "QR Code Detected",
        description: "Processing image...",
      });
      handleScan();
    }
  };

  return (
    <div className="space-y-6">
      {/* Scanner Interface */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center space-x-2">
            <Scan className="w-5 h-5" />
            <span>Ticket Scanner</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Camera View Placeholder */}
          <div className="relative bg-gray-100 rounded-lg h-64 flex items-center justify-center border-2 border-dashed border-gray-300">
            {isScanning ? (
              <div className="text-center">
                <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-2 text-blue-600" />
                <p className="text-gray-600">Scanning QR code...</p>
              </div>
            ) : (
              <div className="text-center">
                <Camera className="w-12 h-12 mx-auto mb-2 text-gray-400" />
                <p className="text-gray-600">Point camera at QR code</p>
              </div>
            )}
          </div>

          {/* Scan Buttons */}
          <div className="grid grid-cols-2 gap-3">
            <Button 
              onClick={handleScan} 
              disabled={isScanning}
              className="flex items-center space-x-2"
            >
              <Scan className="w-4 h-4" />
              <span>Scan QR</span>
            </Button>
            
            <Button 
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center space-x-2"
            >
              <Camera className="w-4 h-4" />
              <span>Upload Image</span>
            </Button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileUpload}
            className="hidden"
          />

          {!isOnline && (
            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
              <p className="text-sm text-yellow-800">
                📱 Offline mode: Scans will be stored locally and synced when online
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Last Scan Result */}
      {lastScanResult && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span>Last Scan Result</span>
              <Badge 
                variant={
                  lastScanResult.status === "valid" ? "default" : 
                  lastScanResult.status === "suspicious" ? "secondary" : "destructive"
                }
              >
                {lastScanResult.status}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {lastScanResult.status === "valid" ? (
              <div className="space-y-2">
                <div className="flex items-center space-x-2 text-green-600">
                  <CheckCircle className="w-5 h-5" />
                  <span className="font-semibold">Valid Ticket</span>
                </div>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-gray-500">Event</p>
                    <p className="font-medium">{lastScanResult.event}</p>
                  </div>
                  <div>
                    <p className="text-gray-500">Seat</p>
                    <p className="font-medium">{lastScanResult.seat}</p>
                  </div>
                  <div>
                    <p className="text-gray-500">Blockchain</p>
                    <p className="font-medium">{lastScanResult.blockchain}</p>
                  </div>
                  <div>
                    <p className="text-gray-500">Owner</p>
                    <p className="font-mono text-xs">{lastScanResult.owner}</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center space-x-2 text-red-600">
                  <XCircle className="w-5 h-5" />
                  <span className="font-semibold">Invalid Ticket</span>
                </div>
                <p className="text-gray-600">{lastScanResult.reason}</p>
                {lastScanResult.flagged && (
                  <Badge variant="destructive">Flagged for Review</Badge>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
};
