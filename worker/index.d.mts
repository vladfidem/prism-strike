export const RECONNECT_GRACE_MS: number;
export const IDLE_ROOM_TTL_MS: number;

export interface RoomAlarmState {
  disconnectDeadlines?: Array<number | null>;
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
  alarm(): Promise<void>;
}

declare const worker: {
  fetch(request: Request, env: Record<string, unknown>): Promise<Response>;
};

export default worker;
