import QRCode from 'qrcode';
import type {
  ActionResult,
  ClientMatchView,
  GridCoord,
  PlacedResonator,
  PlayerIndex,
  QuickEmoteId,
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
  | { type: 'queue_waiting'; overdriveEnabled: boolean }
  | {
      type: 'match_found';
      code: string;
      token: string;
      playerIndex: PlayerIndex;
      overdriveEnabled: boolean;
    }
  | { type: 'peer_joined'; code: string; connectedCount: number }
  | { type: 'peer_reconnecting'; code: string; graceMs: number }
  | { type: 'peer_reconnected'; code: string; connectedCount: number }
  | {
      type: 'state';
      code: string;
      connectedCount: number;
      state: ClientMatchView;
      opponentName?: string | null;
      turnRemainingMs?: number | null;
      turnDurationMs?: number;
    }
  | {
      type: 'elo_updated';
      playerId: string;
      before: number;
      after: number;
      delta: number;
    }
  | {
      type: 'action_resolved';
      code: string;
      result: Extract<ActionResult, { ok: true }>;
      state: ClientMatchView;
      autoFired?: boolean;
      turnRemainingMs?: number | null;
      turnDurationMs?: number;
    }
  | {
      type: 'turn_timeout';
      code: string;
      playerIndex: PlayerIndex;
      forfeited: boolean;
      state: ClientMatchView;
      turnRemainingMs?: number | null;
      turnDurationMs?: number;
    }
  | { type: 'emote'; code: string; emoteId: QuickEmoteId; fromPlayer: PlayerIndex }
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
  const res = await fetch(`/api/lan-info?room=${encodeURIComponent(code)}`, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error('Failed to fetch LAN invite');
  }
  const info = (await res.json()) as LanInviteInfo;
  if (!info.qrDataUrl && info.roomUrl) {
    try {
      info.qrDataUrl = await QRCode.toDataURL(info.roomUrl, {
        margin: 2,
        width: 240,
        color: {
          dark: '#12f2ff',
          light: '#091122',
        },
      });
    } catch {
      // QR canvas unavailable
    }
  }
  return info;
}

export class LanClient {
  private ws: WebSocket | null = null;
  private lastHoverSentAt = 0;
  private lastHoverKey = '';
  private closedManually = false;
  private session: { code: string; sessionToken: string } | null = null;
  private playerId: string | null = null;
  private queuedOverdrive: boolean | null = null;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private reconnectAttempt = 0;

  constructor(private readonly onEvent: (event: LanServerEvent) => void) {}

  setPlayerId(playerId: string): void {
    this.playerId = playerId;
  }

  private withPlayerId(query: Record<string, string>): Record<string, string> {
    return this.playerId ? { ...query, pid: this.playerId } : query;
  }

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

  /**
   * Opens a WebSocket with URL query routing (/ws?action=create|join|resume) so both
   * the local Node hub and Cloudflare Durable Objects route rooms identically.
   */
  private openSocket(query: Record<string, string>): Promise<WebSocket> {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const qs = new URLSearchParams(query).toString();
    const url = `${proto}//${window.location.host}/ws?${qs}`;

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

          if (parsed.type === 'match_found') {
            this.queuedOverdrive = null;
            this.session = { code: parsed.code, sessionToken: parsed.token };
            this.reconnectAttempt = 0;
            this.onEvent(parsed);
            void this.openSocket(
              this.withPlayerId({ action: 'resume', code: parsed.code, token: parsed.token }),
            ).catch(() => {
              this.scheduleReconnect();
            });
            return;
          }

          if (parsed.type === 'error' && parsed.reason === 'match-retry' && this.queuedOverdrive !== null) {
            const od = this.queuedOverdrive;
            void this.openSocket({ action: 'quickmatch', overdrive: od ? '1' : '0' }).catch(() => {
              this.queuedOverdrive = null;
              this.onEvent({ type: 'error', reason: 'matchmaking-unavailable' });
            });
            return;
          }

          if (
            (parsed.type === 'room_created' || parsed.type === 'room_joined' || parsed.type === 'room_resumed') &&
            parsed.sessionToken
          ) {
            this.session = { code: parsed.code, sessionToken: parsed.sessionToken };
            if (parsed.type === 'room_resumed' && this.reconnectAttempt > 0) {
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
        if (this.ws !== ws) {
          return;
        }
        this.ws = null;
        if (this.heartbeatTimer !== null) {
          window.clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        if (!this.closedManually && opened) {
          if (this.session) {
            this.scheduleReconnect();
          } else {
            this.queuedOverdrive = null;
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
      void this.openSocket(this.withPlayerId({ action: 'resume', code, token: sessionToken })).catch(() => {
        this.scheduleReconnect();
      });
    }, delay);
  }

  private connectFresh(query: Record<string, string>): Promise<WebSocket> {
    this.disconnect();
    this.closedManually = false;
    return this.openSocket(query);
  }

  private send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  async createRoom(overdriveEnabled: boolean): Promise<void> {
    this.queuedOverdrive = null;
    await this.connectFresh(this.withPlayerId({ action: 'create', overdrive: overdriveEnabled ? '1' : '0' }));
  }

  async quickMatch(overdriveEnabled: boolean): Promise<void> {
    this.queuedOverdrive = overdriveEnabled;
    await this.connectFresh({ action: 'quickmatch', overdrive: overdriveEnabled ? '1' : '0' });
  }

  async joinRoom(code: string): Promise<void> {
    this.queuedOverdrive = null;
    await this.connectFresh(this.withPlayerId({ action: 'join', code: code.trim().toUpperCase().slice(0, 4) }));
  }

  sendEmote(emoteId: QuickEmoteId): void {
    this.send({ type: 'emote', emoteId });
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
    const wasQueuing = this.queuedOverdrive !== null;
    this.closedManually = true;
    this.lastHoverKey = '';
    this.session = null;
    this.queuedOverdrive = null;
    this.reconnectAttempt = 0;
    this.clearTimers();
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: wasQueuing ? 'cancel_queue' : 'leave' }));
      }
      this.ws.close();
      this.ws = null;
    }
  }
}
