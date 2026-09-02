export interface VouchLiveSocket {
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface VouchLiveWebSocketHandlers {
  onStats?: (stats: {
    valid: number;
    invalid: number;
    suspicious: number;
    total: number;
  }) => void;
  onScan?: (scan: unknown) => void;
  onError?: (error: unknown) => void;
}

export interface OpenVouchLiveWebSocketOptions {
  eventId: string;
  wsBaseUrl: string;
  getAccessToken: () => Promise<string>;
  refreshAccessToken: () => Promise<string>;
  handlers: VouchLiveWebSocketHandlers;
  createSocket: (url: string) => VouchLiveSocket;
  reconnectBaseDelayMs?: number;
}

/**
 * Opens a Vouch live-stats connection and reconnects only for token expiry or
 * transient network closes. Policy closes (such as removed event access) are
 * terminal so a removed validator cannot regain access with the old session.
 */
export function openVouchLiveWebSocket({
  eventId,
  wsBaseUrl,
  getAccessToken,
  refreshAccessToken,
  handlers,
  createSocket,
  reconnectBaseDelayMs = 1000,
}: OpenVouchLiveWebSocketOptions): () => void {
  let socket: VouchLiveSocket | null = null;
  let stopped = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;

  const connect = async (forceRefresh = false) => {
    if (stopped) return;

    let accessToken: string;
    try {
      accessToken = forceRefresh ? await refreshAccessToken() : await getAccessToken();
    } catch {
      handlers.onError?.(new Error('Unable to authenticate live event connection'));
      return;
    }

    if (stopped || !accessToken) return;

    const currentSocket = createSocket(
      `${wsBaseUrl.replace(/^http/, 'ws')}/ws/vouch/${encodeURIComponent(eventId)}?token=${encodeURIComponent(accessToken)}`,
    );
    socket = currentSocket;

    currentSocket.onopen = () => {
      reconnectAttempt = 0;
    };
    currentSocket.onmessage = (message) => {
      try {
        const event = JSON.parse(message.data);
        if (event.type === 'initial_stats' || event.type === 'stats' || event.type === 'stats_update') {
          handlers.onStats?.(event.data);
        } else if (event.type === 'scan_result') {
          handlers.onScan?.(event.data);
        } else if (event.type === 'ping') {
          currentSocket.send(JSON.stringify({ type: 'pong' }));
        }
      } catch {
        // Ignore malformed messages from a disconnected peer.
      }
    };
    currentSocket.onerror = (error) => handlers.onError?.(error);
    currentSocket.onclose = (event) => {
      if (socket === currentSocket) socket = null;
      if (stopped) return;

      const tokenExpired = event.code === 1008 && event.reason === 'Access token expired';
      const policyClose = event.code === 1008 && !tokenExpired;
      if (policyClose) {
        stopped = true;
        return;
      }

      const delay = Math.min(reconnectBaseDelayMs * 2 ** reconnectAttempt, 15000);
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => connect(tokenExpired), delay);
    };
  };

  void connect();

  return () => {
    stopped = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    socket?.close();
    socket = null;
  };
}