
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Scan, CheckCircle, XCircle, Camera, RefreshCw, Users, Shield, Nfc } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useEvent } from "@/contexts/EventContext";
import { getCapabilities, readNFC, scanQR, type ScanPayload } from "@/lib/native/scanner";
import { scanner, type ScanResponse } from "@/lib/api";

interface EnhancedScannerInterfaceProps {
  isOnline: boolean;
}

interface OfflineScan {
  payload: string;
  eventId: string;
  gateLocation: string;
  timestamp: string;
  source: ScanPayload["source"];
}

const OFFLINE_SCAN_KEY = "vouch_offline_scans";

function readOfflineScans(): OfflineScan[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(OFFLINE_SCAN_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const EnhancedScannerInterface = ({ isOnline }: EnhancedScannerInterfaceProps) => {
  const { toast } = useToast();
  const { currentEvent, refreshEventData } = useEvent();
  const [isScanning, setIsScanning] = useState(false);
  const [lastScanResult, setLastScanResult] = useState<any>(null);
  const [scanHistory, setScanHistory] = useState<any[]>([]);
  const [manualPayload, setManualPayload] = useState("");
  const [queuedCount, setQueuedCount] = useState(() => readOfflineScans().length);
  const [caps, setCaps] = useState({ isNative: false, platform: "web", hasCamera: false, hasNFC: false });
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getCapabilities().then(setCaps).catch(() => undefined);
  }, []);

  const buildResult = (response: ScanResponse, payload: ScanPayload) => {
    const ticketEvent = typeof response.ticket?.event === "string"
      ? response.ticket.event
      : response.ticket?.event?.title;
    const ticketOwner = typeof response.ticket?.owner === "string"
      ? response.ticket.owner
      : response.ticket?.owner?.profile?.displayName;
    return {
      id: response.ticket?.id ?? payload.raw,
      status: response.result,
      reason: response.reason,
      event: ticketEvent ?? currentEvent?.name ?? "Event",
      seat: response.ticket?.seatInfo ?? "—",
      owner: ticketOwner ?? "—",
      source: payload.source === "nfc" ? "NFC tag" : "QR code",
      timestamp: response.timestamp,
      requiresManualReview: response.result === "suspicious",
    };
  };

  const announceResult = (result: any) => {
    setLastScanResult(result);
    setScanHistory(prev => [result, ...prev.slice(0, 9)]);

    if (result.status === "pending") {
      toast({
        title: "Scan saved offline",
        description: "Do not admit yet. Vouch will validate this ticket when connectivity returns.",
      });
    } else if (result.status === "valid") {
      toast({
        title: "Valid ticket",
        description: result.seat && result.seat !== "—"
          ? `Seat ${result.seat} — entry approved`
          : "Entry approved",
      });
    } else if (result.status === "suspicious") {
      toast({
        title: "Suspicious ticket",
        description: `${result.reason ?? "Manual review required"} — do not admit automatically`,
        variant: "destructive",
      });
    } else {
      toast({
        title: "Invalid ticket",
        description: result.reason ?? "This ticket cannot be admitted",
        variant: "destructive",
      });
    }
  };

  const queueOfflineScan = (payload: ScanPayload) => {
    if (!currentEvent) return;
    const queued: OfflineScan = {
      payload: payload.raw.trim(),
      eventId: currentEvent.id,
      gateLocation: "Gate A",
      timestamp: new Date().toISOString(),
      source: payload.source,
    };
    const scans = [...readOfflineScans(), queued];
    localStorage.setItem(OFFLINE_SCAN_KEY, JSON.stringify(scans));
    setQueuedCount(scans.length);
    announceResult({
      id: payload.raw,
      status: "pending",
      reason: "Queued for server validation. Entry is not approved yet.",
      event: currentEvent.name,
      source: payload.source === "nfc" ? "NFC tag" : "QR code",
      timestamp: queued.timestamp,
    });
  };

  const syncQueuedScans = async () => {
    if (!currentEvent || !isOnline) return;
    const allQueued = readOfflineScans();
    const eventScans = allQueued.filter((scan) => scan.eventId === currentEvent.id);
    if (eventScans.length === 0) return;

    try {
      const response = await scanner.syncOffline(eventScans.map(({ source: _source, ...scan }) => scan));
      const failedPayloads = new Set(
        response.results.filter((result) => !result.synced).map((result) => `${result.payload}:${result.timestamp}`),
      );
      const remaining = allQueued.filter((scan) =>
        scan.eventId !== currentEvent.id || failedPayloads.has(`${scan.payload}:${scan.timestamp}`)
      );
      localStorage.setItem(OFFLINE_SCAN_KEY, JSON.stringify(remaining));
      setQueuedCount(remaining.length);

      response.results.forEach((result) => {
        if (!result.synced) return;
        announceResult({
          id: result.payload,
          status: result.result,
          reason: result.result === "valid"
            ? "Offline scan validated — entry approved"
            : "Offline scan was rejected by the server",
          event: currentEvent.name,
          source: "Offline queue",
          timestamp: result.timestamp,
          requiresManualReview: result.result === "suspicious",
        });
      });
      await refreshEventData();
      toast({
        title: "Offline scans synced",
        description: `${response.synced} queued scan${response.synced === 1 ? "" : "s"} checked by Vouch.`,
      });
    } catch {
      // Keep every queued scan for the next online/reconnect attempt.
    }
  };

  useEffect(() => {
    if (isOnline && currentEvent) syncQueuedScans();
    // Sync only when connectivity or the selected event changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, currentEvent?.id]);

  const validatePayload = async (payload: ScanPayload) => {
    if (!currentEvent) throw new Error("Select an event before scanning");
    if (!payload.raw.trim()) throw new Error("The scanned QR code was empty");
    if (!isOnline) {
      queueOfflineScan(payload);
      return;
    }
    try {
      const response = await scanner.validate({
        payload: payload.raw.trim(),
        eventId: currentEvent.id,
        gateLocation: "Gate A",
      });
      announceResult(buildResult(response, payload));
      await refreshEventData();
    } catch (error) {
      if (!navigator.onLine || error instanceof TypeError) {
        queueOfflineScan(payload);
        return;
      }
      throw error;
    }
  };

  const handleScan = async () => {
    setIsScanning(true);
    try {
      const payload = await scanQR();
      await validatePayload(payload);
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
      await validatePayload(payload);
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
      toast({
        title: "Image decoding is unavailable",
        description: "Use the device camera or paste the signed QR payload below.",
        variant: "destructive",
      });
    }
  };

  const handleManualValidation = async () => {
    setIsScanning(true);
    try {
      await validatePayload({ raw: manualPayload, source: "qr" });
      setManualPayload("");
    } catch (err: any) {
      toast({
        title: "Validation failed",
        description: err?.message ?? "Could not validate ticket",
        variant: "destructive",
      });
    } finally {
      setIsScanning(false);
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
                {scanHistory.length} scans · {queuedCount} queued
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
                <p className="text-gray-600">Checking ticket with Vouch…</p>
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
                <p className="text-xs text-gray-500 mt-1">Live backend validation enabled</p>
              </div>
            )}
          </div>

          {!caps.isNative && (
            <div className="flex gap-2">
              <Input
                value={manualPayload}
                onChange={(event) => setManualPayload(event.target.value)}
                placeholder="Paste a signed ticket QR payload"
                aria-label="Ticket QR payload"
              />
              <Button
                type="button"
                onClick={handleManualValidation}
                disabled={isScanning || !manualPayload.trim()}
              >
                Validate
              </Button>
            </div>
          )}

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
              Running in web preview — paste a real ticket payload above. Install the Android build for camera and NFC scanning.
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
              <span>Signature Verified</span>
            </div>
            <div className="flex items-center space-x-2">
              <Users className="w-4 h-4 text-blue-600" />
               <span>{queuedCount ? `${queuedCount} awaiting sync` : "Team Synced"}</span>
            </div>
          </div>

          {!isOnline && (
            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-3">
              <p className="text-sm text-yellow-800">
                Offline scans are stored on this device and synced automatically. Entry is not approved until Vouch validates them.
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
                  lastScanResult.status === "suspicious" || lastScanResult.status === "pending" ? "secondary" : "destructive"
                }
              >
                {lastScanResult.status}
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {lastScanResult.status === "pending" ? (
              <div className="space-y-2 text-amber-700">
                <div className="flex items-center space-x-2">
                  <RefreshCw className="w-5 h-5" />
                  <span className="font-semibold">Pending server validation — do not admit yet</span>
                </div>
                <p>{lastScanResult.reason}</p>
              </div>
            ) : lastScanResult.status === "valid" ? (
              <div className="space-y-3">
                <div className="flex items-center space-x-2 text-green-600">
                  <CheckCircle className="w-5 h-5" />
                  <span className="font-semibold">Valid Ticket — Entry Approved</span>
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
                    <p className="text-gray-500">Source</p>
                    <p className="font-medium">{lastScanResult.source}</p>
                  </div>
                  <div>
                    <p className="text-gray-500">Ticket holder</p>
                    <p className="font-medium">{lastScanResult.owner}</p>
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
                        scan.status === "suspicious" || scan.status === "pending" ? "secondary" : "destructive"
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
