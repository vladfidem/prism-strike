export const RECONNECT_GRACE_MS: number;
export const IDLE_ROOM_TTL_MS: number;
export const TURN_TIME_MS: number;
export const MAX_CONSECUTIVE_TIMEOUTS: number;
export const EMOTE_COOLDOWN_MS: number;

export interface RoomAlarmState {
  disconnectDeadlines?: Array<number | null>;
  turnDeadlineAt?: number | null;
  idleExpiresAt?: number | null;
}

export function computeNextAlarmTime(room: RoomAlarmState | null | undefined): number | null;

export class PrismRoom {
  constructor(ctx: unknown, env: unknown);
  loadRoom(): Promise<Record<string, unknown> | null>;
  saveRoom(room: Record<string, unknown>): Promise<void>;
  deleteRoom(): Promise<void>;
  scheduleNextDeadlineAlarm(room: RoomAlarmState | null | undefined): Promise<void>;
  touchIdleExpiry(room: RoomAlarmState): void;
  fetch(request: Request): Promise<Response>;
  webSocketMessage(ws: unknown, raw: string): Promise<void>;
  alarm(): Promise<void>;
}

export class Matchmaker {
  constructor(ctx: unknown, env: unknown);
  fetch(request: Request): Promise<Response>;
  webSocketMessage(ws: unknown, raw: string): Promise<void>;
}

declare const worker: {
  fetch(request: Request, env: Record<string, unknown>): Promise<Response>;
};

export default worker;
