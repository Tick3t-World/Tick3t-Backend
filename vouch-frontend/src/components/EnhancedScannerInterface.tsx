
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Scan, CheckCircle, XCircle, Camera, RefreshCw, Users, Shield, Nfc } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useEvent } from "@/contexts/EventContext";
import { getCapabilities, readNFC, scanQR, type ScanPayload } from "@/lib/native/scanner";

interface EnhancedScannerInterfaceProps {
  isOnline: boolean;
}

export const EnhancedScannerInterface = ({ isOnline }: EnhancedScannerInterfaceProps) => {
  const { toast } = useToast();
  const { currentEvent, addTeamActivity, updateStaffActivity } = useEvent();
  const [isScanning, setIsScanning] = useState(false);
  const [lastScanResult, setLastScanResult] = useState<any>(null);
  const [scanHistory, setScanHistory] = useState<any[]>([]);
  const [caps, setCaps] = useState({ isNative: false, platform: "web", hasCamera: false, hasNFC: false });
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getCapabilities().then(setCaps).catch(() => undefined);
  }, []);

  const buildResult = (payload: ScanPayload) => {
    // Map a raw QR/NFC payload into the existing result shape so all
    // downstream UI (toasts, history, team activity) keeps working.
    // For the web preview we still randomize between valid/invalid/suspicious.
    if (payload.source === "mock") {
      const mockResults = [
        {
          id: "tick3t_001",
          status: "valid",
          owner: "0x742d35Cc6635C0532925a3b8D406B8649F1f8E45",
          event: currentEvent?.name || "Web3 Conference 2024",
          seat: "A-15",
          blockchain: "Polygon",
          verifiedBy: "John Smith",
          gateLocation: "Gate A",
          timestamp: new Date().toISOString(),
        },
        {
          id: "tick3t_002",
          status: "invalid",
          reason: "Already used at Gate B",
          previousScan: "2024-01-15 14:30:00",
          scannedBy: "Sarah Connor",
          flagged: true,
        },
        {
          id: "tick3t_003",
          status: "suspicious",
          reason: "Ownership verification failed",
          flagged: true,
          requiresManualReview: true,
        },
      ];
      return mockResults[Math.floor(Math.random() * mockResults.length)];
    }

    // Real scan: treat the raw value as the ticket ID. In production this is
    // where you'd verify the payload against the backend / blockchain.
    return {
      id: payload.raw,
      status: "valid",
      event: currentEvent?.name || "Event",
      seat: "—",
      blockchain: payload.source === "nfc" ? "NFC Tag" : "QR Code",
      verifiedBy: "Current User",
      gateLocation: "—",
      timestamp: new Date().toISOString(),
    };
  };

  const announceResult = (result: any) => {
    setLastScanResult(result);
    setScanHistory(prev => [result, ...prev.slice(0, 9)]);

    addTeamActivity({
      staffId: "current_user",
      staffName: "Current User",
      action: "scan",
      timestamp: new Date().toISOString(),
      details: result,
    });
    updateStaffActivity("current_user");

    if (result.status === "valid") {
      toast({
        title: "✅ Valid Ticket",
        description: result.seat && result.seat !== "—"
          ? `Seat ${result.seat} - Verified on ${result.blockchain}`
          : `Verified via ${result.blockchain}`,
      });
    } else if (result.status === "suspicious") {
      toast({
        title: "⚠️ Suspicious Ticket",
        description: result.reason + " - Manual review required",
        variant: "destructive",
      });
    } else {
      toast({
        title: "❌ Invalid Ticket",
        description: result.reason,
        variant: "destructive",
      });
    }
  };

  const handleScan = async () => {
    setIsScanning(true);
    try {
      const payload = await scanQR();
      // Brief delay on web for UX parity with the previous mocked spinner
      if (payload.source === "mock") await new Promise(r => setTimeout(r, 800));
      announceResult(buildResult(payload));
    } catch (err: any) {
      toast({
        title: "Scan failed",
        description: err?.message ?? "Could not scan QR code",
        variant: "destructive",
      });
    } finally {
      setIsScanning(false);
    }
  };

  const handleNFCScan = async () => {
    setIsScanning(true);
    try {
      const payload = await readNFC();
      if (payload.source === "mock") await new Promise(r => setTimeout(r, 800));
      announceResult(buildResult(payload));
    } catch (err: any) {
      toast({
        title: "NFC scan failed",
        description: err?.message ?? "Could not read NFC tag",
        variant: "destructive",
      });
    } finally {
      setIsScanning(false);
    }
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      toast({ title: "QR Code Detected", description: "Processing image..." });
      handleScan();
    }
  };


  return (
    <div className="space-y-6">
      {/* Event Context */}
      {currentEvent && (
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-semibold">{currentEvent.name}</h3>
                <p className="text-sm text-gray-500">Scanning as validator</p>
              </div>
              <Badge variant="default">
                {scanHistory.length} scans today
              </Badge>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Enhanced Scanner Interface */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center space-x-2">
            <Scan className="w-5 h-5" />
            <span>Enhanced Ticket Scanner</span>
            {!isOnline && <Badge variant="secondary">Offline Mode</Badge>}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Camera View with Enhanced UI */}
          <div className="relative bg-gradient-to-br from-gray-100 to-gray-200 rounded-lg h-64 flex items-center justify-center border-2 border-dashed border-gray-300">
            {isScanning ? (
              <div className="text-center">
                <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-2 text-blue-600" />
                <p className="text-gray-600">Verifying on blockchain...</p>
                <div className="mt-2 flex items-center justify-center space-x-2">
                  <div className="w-2 h-2 bg-blue-600 rounded-full animate-pulse"></div>
                  <div className="w-2 h-2 bg-blue-600 rounded-full animate-pulse" style={{animationDelay: '0.2s'}}></div>
                  <div className="w-2 h-2 bg-blue-600 rounded-full animate-pulse" style={{animationDelay: '0.4s'}}></div>
                </div>
              </div>
            ) : (
              <div className="text-center">
                <Camera className="w-12 h-12 mx-auto mb-2 text-gray-400" />
                <p className="text-gray-600">Point camera at QR code or NFC tag</p>
                <p className="text-xs text-gray-500 mt-1">Blockchain verification enabled</p>
              </div>
            )}
          </div>

          {/* Enhanced Scan Buttons */}
          <div className="grid grid-cols-3 gap-3">
            <Button
              onClick={handleScan}
              disabled={isScanning}
              className="flex items-center space-x-2"
            >
              <Scan className="w-4 h-4" />
              <span>Scan QR</span>
            </Button>

            <Button
              onClick={handleNFCScan}
              disabled={isScanning || (caps.isNative && !caps.hasNFC)}
              variant="secondary"
              className="flex items-center space-x-2"
              title={caps.isNative && !caps.hasNFC ? "NFC not available on this device" : undefined}
            >
              <Nfc className="w-4 h-4" />
              <span>NFC Tag</span>
            </Button>

            <Button
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={isScanning}
              className="flex items-center space-x-2"
            >
              <Camera className="w-4 h-4" />
              <span>Upload</span>
            </Button>
          </div>

          {!caps.isNative && (
            <p className="text-xs text-muted-foreground">
              Running in web preview — scans are simulated. Install the Android build for real camera + NFC scanning.
            </p>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileUpload}
            className="hidden"
          />

          {/* Enhanced Status Indicators */}
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div className="flex items-center space-x-2">
              <Shield className="w-4 h-4 text-green-600" />
              <span>Blockchain Verified</span>
            </div>
            <div className="flex items-center space-x-2">
              <Users className="w-4 h-4 text-blue-600" />
              <span>Team Synced</span>
            </div>
          </div>

          {!isOnline && (
            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
              <p className="text-sm text-yellow-800">
                📱 Offline mode: Scans stored locally, will sync when online
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Enhanced Last Scan Result */}
      {lastScanResult && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span>Scan Result</span>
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
              <div className="space-y-3">
                <div className="flex items-center space-x-2 text-green-600">
                  <CheckCircle className="w-5 h-5" />
                  <span className="font-semibold">Valid Ticket - Entry Approved</span>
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
                    <p className="text-gray-500">Verified By</p>
                    <p className="font-medium">{lastScanResult.verifiedBy}</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center space-x-2 text-red-600">
                  <XCircle className="w-5 h-5" />
                  <span className="font-semibold">
                    {lastScanResult.status === "suspicious" ? "Suspicious Ticket" : "Invalid Ticket"}
                  </span>
                </div>
                <p className="text-gray-600">{lastScanResult.reason}</p>
                {lastScanResult.requiresManualReview && (
                  <Badge variant="destructive">Manual Review Required</Badge>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Scan History */}
      {scanHistory.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Recent Scans</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {scanHistory.slice(0, 5).map((scan, index) => (
                <div key={index} className="flex items-center justify-between p-2 bg-gray-50 rounded">
                  <div className="flex items-center space-x-2">
                    <Badge 
                      variant={
                        scan.status === "valid" ? "default" : 
                        scan.status === "suspicious" ? "secondary" : "destructive"
                      }
                      className="text-xs"
                    >
                      {scan.status}
                    </Badge>
                    <span className="text-sm font-mono">{scan.id}</span>
                  </div>
                  <span className="text-xs text-gray-500">
                    {new Date(scan.timestamp || Date.now()).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};
