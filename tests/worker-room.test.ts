import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

import {
  IDLE_ROOM_TTL_MS,
  PrismRoom,
  RECONNECT_GRACE_MS,
  computeNextAlarmTime,
} from '../worker/index.mjs';

interface MockSocket {
  sent: unknown[];
  closed: { code?: number; reason?: string } | null;
  send: (raw: string) => void;
  close: (code?: number, reason?: string) => void;
}

function createMockSocket(): MockSocket {
  const sock: MockSocket = {
    sent: [],
    closed: null,
    send(raw: string) {
      sock.sent.push(JSON.parse(raw));
    },
    close(code?: number, reason?: string) {
      sock.closed = { code, reason };
    },
  };
  return sock;
}

function createMockCtx() {
  const store = new Map<string, unknown>();
  let alarmAt: number | null = null;
  const sockets = new Map<MockSocket, string[]>();

  return {
    storage: {
      async get(key: string) {
        return store.get(key);
      },
      async put(key: string, val: unknown) {
        store.set(key, val);
      },
      async setAlarm(ts: number) {
        alarmAt = ts;
      },
      async deleteAlarm() {
        alarmAt = null;
      },
      async deleteAll() {
        store.clear();
      },
    },
    acceptWebSocket(ws: MockSocket, tags: string[] = []) {
      sockets.set(ws, tags);
    },
    getWebSockets(tag?: string) {
      const list: MockSocket[] = [];
      for (const [ws, tags] of sockets.entries()) {
        if (!ws.closed && (!tag || tags.includes(tag))) {
          list.push(ws);
        }
      }
      return list;
    },
    getTags(ws: MockSocket) {
      return sockets.get(ws) ?? [];
    },
    _getAlarm: () => alarmAt,
    _hasRoom: () => store.has('room'),
    _addSocket(ws: MockSocket, tags: string[]) {
      sockets.set(ws, tags);
    },
  };
}

describe('PrismRoom idle TTL & alarm scheduling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T20:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('picks the earliest deadline between disconnect grace and idle TTL', () => {
    const now = Date.now();
    expect(
      computeNextAlarmTime({
        disconnectDeadlines: [null, null],
        idleExpiresAt: now + IDLE_ROOM_TTL_MS,
      }),
    ).toBe(now + IDLE_ROOM_TTL_MS);

    expect(
      computeNextAlarmTime({
        disconnectDeadlines: [now + RECONNECT_GRACE_MS, null],
        idleExpiresAt: now + IDLE_ROOM_TTL_MS,
      }),
    ).toBe(now + RECONNECT_GRACE_MS);

    expect(computeNextAlarmTime({ disconnectDeadlines: [null, null] })).toBeNull();
  });

  it('expires an idle room after IDLE_ROOM_TTL_MS, notifies sockets, and clears storage', async () => {
    const ctx = createMockCtx();
    const roomObj = new PrismRoom(ctx as never, {} as never);
    const p0 = createMockSocket();
    ctx._addSocket(p0, ['p0']);

    const createdAt = Date.now();
    await roomObj.saveRoom({
      code: 'ABCD',
      tokens: ['tok0', null],
      disconnectDeadlines: [null, null],
      rematch: [false, false],
      idleExpiresAt: createdAt + IDLE_ROOM_TTL_MS,
      match: { phase: 'placement' },
    });
    await roomObj.scheduleNextDeadlineAlarm(await roomObj.loadRoom());
    expect(ctx._getAlarm()).toBe(createdAt + IDLE_ROOM_TTL_MS);

    // Before TTL: room stays alive
    vi.advanceTimersByTime(IDLE_ROOM_TTL_MS - 1000);
    await roomObj.alarm();
    expect(ctx._hasRoom()).toBe(true);
    expect(p0.closed).toBeNull();

    // At TTL: room expires, notifies player, closes socket, wipes storage
    vi.advanceTimersByTime(1000);
    await roomObj.alarm();
    expect(ctx._hasRoom()).toBe(false);
    expect(ctx._getAlarm()).toBeNull();
    expect(p0.sent).toContainEqual({ type: 'error', reason: 'room-expired' });
    expect(p0.closed).toEqual({ code: 1000, reason: 'room-expired' });
  });
});
