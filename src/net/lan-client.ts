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
}

export type LanServerEvent =
  | { type: 'room_created'; code: string; playerIndex: PlayerIndex; overdriveEnabled: boolean; connectedCount: number }
  | { type: 'room_joined'; code: string; playerIndex: PlayerIndex; overdriveEnabled: boolean; connectedCount: number }
  | { type: 'peer_joined'; code: string; connectedCount: number }
  | { type: 'state'; code: string; connectedCount: number; state: ClientMatchView }
  | { type: 'action_resolved'; code: string; result: Extract<ActionResult, { ok: true }>; state: ClientMatchView }
  | { type: 'ghost_cursor'; coord: GridCoord | null }
  | { type: 'rematch_requested' }
  | { type: 'peer_left'; code: string }
  | { type: 'error'; reason: string }
  | { type: 'disconnected' };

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

  constructor(private readonly onEvent: (event: LanServerEvent) => void) {}

  private connect(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve(this.ws);
    }
    this.disconnect();
    this.closedManually = false;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      let opened = false;

      ws.addEventListener('open', () => {
        opened = true;
        resolve(ws);
      });

      ws.addEventListener('message', (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as LanServerEvent;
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
        if (!this.closedManually && opened) {
          this.onEvent({ type: 'disconnected' });
        }
      });
    });
  }

  private send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  async createRoom(overdriveEnabled: boolean): Promise<void> {
    await this.connect();
    this.send({ type: 'create', overdriveEnabled });
  }

  async joinRoom(code: string): Promise<void> {
    await this.connect();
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
    if (this.ws) {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'leave' }));
      }
      this.ws.close();
      this.ws = null;
    }
  }
}
