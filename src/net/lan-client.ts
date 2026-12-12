import type {
  ActionResult,
  ClientMatchView,
  GridCoord,
  PlacedResonator,
  PlayerIndex,
  TurnAction,
} from '../game/engine.mjs';

export interface LanInviteInfo {
  ip: string | null;
  origin: string;
  roomUrl: string;
  qrDataUrl: string;
  isPublic?: boolean;
}

export type LanServerEvent =
  | {
      type: 'room_created';
      code: string;
      playerIndex: PlayerIndex;
      sessionToken?: string;
      overdriveEnabled: boolean;
      connectedCount: number;
    }
  | {
      type: 'room_joined';
      code: string;
      playerIndex: PlayerIndex;
      sessionToken?: string;
      overdriveEnabled: boolean;
      connectedCount: number;
    }
  | {
      type: 'room_resumed';
      code: string;
      playerIndex: PlayerIndex;
      sessionToken?: string;
      overdriveEnabled: boolean;
      connectedCount: number;
    }
  | { type: 'peer_joined'; code: string; connectedCount: number }
  | { type: 'peer_reconnecting'; code: string; graceMs: number }
  | { type: 'peer_reconnected'; code: string; connectedCount: number }
  | { type: 'state'; code: string; connectedCount: number; state: ClientMatchView }
  | { type: 'action_resolved'; code: string; result: Extract<ActionResult, { ok: true }>; state: ClientMatchView }
  | { type: 'ghost_cursor'; coord: GridCoord | null }
  | { type: 'rematch_requested' }
  | { type: 'peer_left'; code: string }
  | { type: 'error'; reason: string }
  | { type: 'reconnecting'; attempt: number }
  | { type: 'reconnected' }
  | { type: 'disconnected' };

const RECONNECT_DELAYS_MS = [700, 1400, 2400, 3800, 5500];
const HEARTBEAT_INTERVAL_MS = 20000;

export async function fetchLanInvite(code: string): Promise<LanInviteInfo> {
  const res = await fetch(`/api/lan-info?room=${encodeURIComponent(code)}`);
  if (!res.ok) {
    throw new Error('Failed to fetch LAN invite');
  }
  return (await res.json()) as LanInviteInfo;
}

export class LanClient {
  private ws: WebSocket | null = null;
  private lastHoverSentAt = 0;
  private lastHoverKey = '';
  private closedManually = false;
  private session: { code: string; sessionToken: string } | null = null;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private reconnectAttempt = 0;

  constructor(private readonly onEvent: (event: LanServerEvent) => void) {}

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer !== null) window.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private openSocket(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve(this.ws);
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      let opened = false;

      ws.addEventListener('open', () => {
        opened = true;
        this.startHeartbeat();
        resolve(ws);
      });

      ws.addEventListener('message', (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as LanServerEvent | { type: 'pong'; ts?: number };
          if (parsed.type === 'pong') return;

          if (
            (parsed.type === 'room_created' || parsed.type === 'room_joined' || parsed.type === 'room_resumed') &&
            parsed.sessionToken
          ) {
            this.session = { code: parsed.code, sessionToken: parsed.sessionToken };
            if (parsed.type === 'room_resumed') {
              this.reconnectAttempt = 0;
              this.onEvent({ type: 'reconnected' });
            }
          }

          if (parsed.type === 'error' && (parsed.reason === 'resume-failed' || parsed.reason === 'room-not-found')) {
            if (this.reconnectAttempt > 0) {
              this.session = null;
              this.clearTimers();
              this.onEvent({ type: 'disconnected' });
              return;
            }
          }

          this.onEvent(parsed);
        } catch {
          // Ignore malformed frame
        }
      });

      ws.addEventListener('error', () => {
        if (!opened) {
          reject(new Error('connect-failed'));
        }
      });

      ws.addEventListener('close', () => {
        if (this.ws === ws) {
          this.ws = null;
        }
        if (this.heartbeatTimer !== null) {
          window.clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        if (!this.closedManually && opened) {
          if (this.session) {
            this.scheduleReconnect();
          } else {
            this.onEvent({ type: 'disconnected' });
          }
        }
      });
    });
  }

  private scheduleReconnect(): void {
    if (this.closedManually || !this.session) return;
    if (this.reconnectAttempt >= RECONNECT_DELAYS_MS.length) {
      this.session = null;
      this.reconnectAttempt = 0;
      this.onEvent({ type: 'disconnected' });
      return;
    }

    const delay = RECONNECT_DELAYS_MS[this.reconnectAttempt]!;
    this.reconnectAttempt += 1;
    this.onEvent({ type: 'reconnecting', attempt: this.reconnectAttempt });

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closedManually || !this.session) return;
      const { code, sessionToken } = this.session;
      void this.openSocket()
        .then(() => {
          this.send({ type: 'resume', code, sessionToken });
        })
        .catch(() => {
          this.scheduleReconnect();
        });
    }, delay);
  }

  private connectFresh(): Promise<WebSocket> {
    this.disconnect();
    this.closedManually = false;
    return this.openSocket();
  }

  private send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  async createRoom(overdriveEnabled: boolean): Promise<void> {
    await this.connectFresh();
    this.send({ type: 'create', overdriveEnabled });
  }

  async joinRoom(code: string): Promise<void> {
    await this.connectFresh();
    this.send({ type: 'join', code: code.trim().toUpperCase() });
  }

  submitFleet(resonators: PlacedResonator[]): void {
    this.send({ type: 'submit_fleet', resonators });
  }

  sendAction(action: TurnAction): void {
    this.lastHoverKey = '';
    this.send({ type: 'action', action });
  }

  sendHover(coord: GridCoord | null): void {
    const key = coord ? `${coord.row},${coord.col}` : '';
    if (key === this.lastHoverKey) return;
    const now = performance.now();
    if (coord !== null && now - this.lastHoverSentAt < 33) return;
    this.lastHoverSentAt = now;
    this.lastHoverKey = key;
    this.send({ type: 'hover', coord });
  }

  requestRematch(): void {
    this.send({ type: 'rematch' });
  }

  disconnect(): void {
    this.closedManually = true;
    this.lastHoverKey = '';
    this.session = null;
    this.reconnectAttempt = 0;
    this.clearTimers();
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'leave' }));
      }
      this.ws.close();
      this.ws = null;
    }
  }
}
