import { DurableObject } from 'cloudflare:workers';
import {
  BOARD_SIZE,
  createMatchState,
  performAction,
  setPlayerFleet,
  toClientView,
} from '../src/game/engine.mjs';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_MSG_BYTES = 64 * 1024;
export const RECONNECT_GRACE_MS = 25_000;
export const IDLE_ROOM_TTL_MS = 15 * 60_000;

export function computeNextAlarmTime(room) {
  const candidates = [];
  if (Array.isArray(room?.disconnectDeadlines)) {
    for (const d of room.disconnectDeadlines) {
      if (typeof d === 'number') candidates.push(d);
    }
  }
  if (typeof room?.idleExpiresAt === 'number') {
    candidates.push(room.idleExpiresAt);
  }
  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

function jsonResponse(data, init = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(init.headers || {}),
    },
  });
}

function generateRoomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  let code = '';
  for (let i = 0; i < 4; i += 1) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return code;
}

function generateSessionToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function withQueryParam(request, key, value) {
  const u = new URL(request.url);
  u.searchParams.set(key, value);
  return new Request(u.toString(), request);
}

function sendJson(ws, payload) {
  if (!ws) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore closed socket writes
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      return jsonResponse({ ok: true, runtime: 'cloudflare-workers' });
    }

    if (url.pathname === '/api/lan-info') {
      const code = (url.searchParams.get('room') ?? '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z]/g, '')
        .slice(0, 4);
      const origin = url.origin;
      const roomUrl = code ? `${origin}/?room=${code}` : origin;
      // Client generates QR locally in browser so Worker stays zero-dependency
      return jsonResponse({ ip: null, origin, roomUrl, qrDataUrl: '', isPublic: true });
    }

    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }
      const action = url.searchParams.get('action') ?? '';
      if (action === 'create') {
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const code = generateRoomCode();
          const stub = env.ROOMS.getByName(code);
          const res = await stub.fetch(withQueryParam(request, 'code', code));
          if (res.status !== 409) return res;
        }
        return new Response('No free room codes', { status: 503 });
      }
      if (action === 'join' || action === 'resume') {
        const code = (url.searchParams.get('code') ?? '')
          .trim()
          .toUpperCase()
          .replace(/[^A-Z]/g, '')
          .slice(0, 4);
        if (code.length !== 4) {
          return new Response('Invalid room code', { status: 400 });
        }
        const stub = env.ROOMS.getByName(code);
        return stub.fetch(withQueryParam(request, 'code', code));
      }
      return new Response('Unsupported WebSocket action', { status: 400 });
    }

    return env.ASSETS.fetch(request);
  },
};

/**
 * Authoritative PRISM STRIKE room Durable Object.
 * Uses WebSocket Hibernation API, persisted room state in DO storage, and Alarms
 * for the 25-second mobile reconnection grace window while running the exact same
 * pure game engine (src/game/engine.mjs) as the Node server.
 */
export class PrismRoom extends DurableObject {
  async loadRoom() {
    return (await this.ctx.storage.get('room')) ?? null;
  }

  async saveRoom(room) {
    await this.ctx.storage.put('room', room);
  }

  async deleteRoom() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  playerSocket(slot) {
    return this.ctx.getWebSockets(`p${slot}`)[0] ?? null;
  }

  slotOf(ws) {
    const tag = this.ctx.getTags(ws)[0];
    if (tag === 'p0') return 0;
    if (tag === 'p1') return 1;
    return -1;
  }

  connectedCount() {
    return (this.playerSocket(0) ? 1 : 0) + (this.playerSocket(1) ? 1 : 0);
  }

  broadcastState(room) {
    const count = this.connectedCount();
    for (const idx of [0, 1]) {
      const sock = this.playerSocket(idx);
      if (!sock) continue;
      sendJson(sock, {
        type: 'state',
        code: room.code,
        connectedCount: count,
        state: toClientView(room.match, idx),
      });
    }
  }

  async scheduleNextDeadlineAlarm(room) {
    const earliest = computeNextAlarmTime(room);
    if (earliest === null) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(earliest);
  }

  touchIdleExpiry(room) {
    room.idleExpiresAt = Date.now() + IDLE_ROOM_TTL_MS;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const action = url.searchParams.get('action') ?? '';
    const code = (url.searchParams.get('code') ?? '').toUpperCase().slice(0, 4);

    let room = await this.loadRoom();

    if (action === 'create') {
      if (room && (this.playerSocket(0) || this.playerSocket(1))) {
        return new Response('Room already active', { status: 409 });
      }
      const overdriveEnabled = url.searchParams.get('overdrive') === '1';
      const token = generateSessionToken();
      room = {
        code,
        tokens: [token, null],
        disconnectDeadlines: [null, null],
        rematch: [false, false],
        idleExpiresAt: Date.now() + IDLE_ROOM_TTL_MS,
        match: createMatchState({ mode: 'lan', overdriveEnabled, quickBattle: false }),
      };
      await this.saveRoom(room);
      await this.scheduleNextDeadlineAlarm(room);

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, ['p0']);
      sendJson(server, {
        type: 'room_created',
        code,
        playerIndex: 0,
        sessionToken: token,
        overdriveEnabled,
        connectedCount: 1,
      });
      return new Response(null, { status: 101, webSocket: client });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const rejectSocket = (reason) => {
      this.ctx.acceptWebSocket(server, ['rejected']);
      sendJson(server, { type: 'error', reason });
      try {
        server.close(1008, reason);
      } catch {
        // Ignore
      }
      return new Response(null, { status: 101, webSocket: client });
    };

    if (!room) {
      return rejectSocket('room-not-found');
    }

    if (action === 'join') {
      // Prefer a fully open slot; if none, allow a player to take over a disconnected slot
      // immediately while the remaining player is still waiting in the room.
      const openSlot =
        !this.playerSocket(1) && room.tokens[1] === null
          ? 1
          : !this.playerSocket(0) && room.tokens[0] === null
            ? 0
            : !this.playerSocket(1)
              ? 1
              : !this.playerSocket(0)
                ? 0
                : -1;
      if (openSlot === -1) {
        return rejectSocket('room-full');
      }
      const token = generateSessionToken();
      room.tokens[openSlot] = token;
      room.disconnectDeadlines[openSlot] = null;
      room.rematch = [false, false];
      this.touchIdleExpiry(room);
      await this.saveRoom(room);
      await this.scheduleNextDeadlineAlarm(room);

      this.ctx.acceptWebSocket(server, [`p${openSlot}`]);
      const count = this.connectedCount();
      sendJson(server, {
        type: 'room_joined',
        code: room.code,
        playerIndex: openSlot,
        sessionToken: token,
        overdriveEnabled: room.match.config.overdriveEnabled,
        connectedCount: count,
      });
      const peer = this.playerSocket(openSlot === 0 ? 1 : 0);
      if (peer) {
        sendJson(peer, { type: 'peer_joined', code: room.code, connectedCount: count });
      }
      this.broadcastState(room);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (action === 'resume') {
      const sessionToken = url.searchParams.get('token') ?? '';
      const slot = room.tokens.findIndex((t) => t !== null && t === sessionToken);
      if (slot === -1) {
        return rejectSocket('resume-failed');
      }
      const prev = this.playerSocket(slot);
      if (prev) {
        try {
          prev.close(1000, 'superseded');
        } catch {
          // Ignore
        }
      }
      room.disconnectDeadlines[slot] = null;
      this.touchIdleExpiry(room);
      await this.saveRoom(room);
      await this.scheduleNextDeadlineAlarm(room);

      this.ctx.acceptWebSocket(server, [`p${slot}`]);
      const count = this.connectedCount();
      sendJson(server, {
        type: 'room_resumed',
        code: room.code,
        playerIndex: slot,
        sessionToken,
        overdriveEnabled: room.match.config.overdriveEnabled,
        connectedCount: count,
      });
      const peer = this.playerSocket(slot === 0 ? 1 : 0);
      if (peer) {
        sendJson(peer, { type: 'peer_reconnected', code: room.code, connectedCount: count });
      }
      sendJson(server, {
        type: 'state',
        code: room.code,
        connectedCount: count,
        state: toClientView(room.match, slot),
      });
      return new Response(null, { status: 101, webSocket: client });
    }

    return rejectSocket('invalid-action');
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MSG_BYTES) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      sendJson(ws, { type: 'error', reason: 'invalid-json' });
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'ping') {
      sendJson(ws, { type: 'pong', ts: typeof msg.ts === 'number' ? msg.ts : Date.now() });
      return;
    }

    const slot = this.slotOf(ws);
    if (slot === -1) return;

    if (msg.type === 'leave') {
      await this.leaveImmediate(ws, slot);
      return;
    }

    const room = await this.loadRoom();
    if (!room) {
      sendJson(ws, { type: 'error', reason: 'room-not-found' });
      return;
    }
    const peer = this.playerSocket(slot === 0 ? 1 : 0);

    if (msg.type === 'submit_fleet') {
      const res = setPlayerFleet(room.match, slot, msg.resonators);
      if (!res.ok) {
        sendJson(ws, { type: 'error', reason: res.reason });
        return;
      }
      this.touchIdleExpiry(room);
      await this.saveRoom(room);
      await this.scheduleNextDeadlineAlarm(room);
      this.broadcastState(room);
      return;
    }

    if (msg.type === 'action') {
      if (!msg.action || typeof msg.action !== 'object') {
        sendJson(ws, { type: 'error', reason: 'invalid-action' });
        return;
      }
      const result = performAction(room.match, slot, msg.action);
      if (!result.ok) {
        sendJson(ws, { type: 'error', reason: result.reason });
        return;
      }
      this.touchIdleExpiry(room);
      await this.saveRoom(room);
      await this.scheduleNextDeadlineAlarm(room);
      if (peer) sendJson(peer, { type: 'ghost_cursor', coord: null });
      for (const idx of [0, 1]) {
        const sock = this.playerSocket(idx);
        if (!sock) continue;
        sendJson(sock, {
          type: 'action_resolved',
          code: room.code,
          result,
          state: toClientView(room.match, idx),
        });
      }
      return;
    }

    if (msg.type === 'hover') {
      if (room.match.phase !== 'battle' || room.match.activePlayer !== slot) return;
      let coord = null;
      if (
        msg.coord &&
        Number.isInteger(msg.coord.row) &&
        Number.isInteger(msg.coord.col) &&
        msg.coord.row >= 0 &&
        msg.coord.row < BOARD_SIZE &&
        msg.coord.col >= 0 &&
        msg.coord.col < BOARD_SIZE
      ) {
        coord = { row: msg.coord.row, col: msg.coord.col };
      }
      if (peer) sendJson(peer, { type: 'ghost_cursor', coord });
      return;
    }

    if (msg.type === 'rematch') {
      if (room.match.phase !== 'finished') return;
      room.rematch[slot] = true;
      if (room.rematch[0] && room.rematch[1]) {
        room.rematch = [false, false];
        room.match = createMatchState({
          mode: 'lan',
          overdriveEnabled: room.match.config.overdriveEnabled,
          quickBattle: false,
        });
        this.touchIdleExpiry(room);
        await this.saveRoom(room);
        await this.scheduleNextDeadlineAlarm(room);
        this.broadcastState(room);
      } else {
        this.touchIdleExpiry(room);
        await this.saveRoom(room);
        await this.scheduleNextDeadlineAlarm(room);
        if (peer) sendJson(peer, { type: 'rematch_requested' });
      }
    }
  }

  async leaveImmediate(ws, slot) {
    const room = await this.loadRoom();
    try {
      ws.close(1000, 'left');
    } catch {
      // Ignore
    }
    if (!room) return;
    room.tokens[slot] = null;
    room.disconnectDeadlines[slot] = null;
    room.rematch[slot] = false;
    const peer = this.playerSocket(slot === 0 ? 1 : 0);
    if (peer) {
      sendJson(peer, { type: 'ghost_cursor', coord: null });
      sendJson(peer, { type: 'peer_left', code: room.code });
    }
    const anyActive = Boolean(peer) || room.disconnectDeadlines.some((d) => typeof d === 'number');
    if (!anyActive) {
      await this.deleteRoom();
    } else {
      await this.saveRoom(room);
      await this.scheduleNextDeadlineAlarm(room);
    }
  }

  async handleDrop(ws) {
    const slot = this.slotOf(ws);
    if (slot === -1) return;
    // Ignore drop if a newer resumed socket already owns this slot
    const current = this.playerSocket(slot);
    if (current && current !== ws) return;

    const room = await this.loadRoom();
    if (!room || room.tokens[slot] === null) return;

    room.rematch[slot] = false;
    room.disconnectDeadlines[slot] = Date.now() + RECONNECT_GRACE_MS;
    await this.saveRoom(room);
    await this.scheduleNextDeadlineAlarm(room);

    const peer = this.playerSocket(slot === 0 ? 1 : 0);
    if (peer) {
      sendJson(peer, { type: 'ghost_cursor', coord: null });
      sendJson(peer, { type: 'peer_reconnecting', code: room.code, graceMs: RECONNECT_GRACE_MS });
    }
  }

  async webSocketClose(ws) {
    await this.handleDrop(ws);
  }

  async webSocketError(ws) {
    await this.handleDrop(ws);
  }

  async alarm() {
    const room = await this.loadRoom();
    if (!room) return;
    const now = Date.now();
    let changed = false;

    for (const slot of [0, 1]) {
      const deadline = room.disconnectDeadlines[slot];
      if (typeof deadline !== 'number' || deadline > now) continue;
      room.disconnectDeadlines[slot] = null;
      if (!this.playerSocket(slot)) {
        room.tokens[slot] = null;
        room.rematch[slot] = false;
        changed = true;
        const peer = this.playerSocket(slot === 0 ? 1 : 0);
        if (peer) {
          sendJson(peer, { type: 'ghost_cursor', coord: null });
          sendJson(peer, { type: 'peer_left', code: room.code });
        }
      }
    }

    const anySocket = Boolean(this.playerSocket(0) || this.playerSocket(1));
    const anyPending = room.disconnectDeadlines.some((d) => typeof d === 'number');
    if (!anySocket && !anyPending) {
      await this.deleteRoom();
      return;
    }

    if (typeof room.idleExpiresAt === 'number' && room.idleExpiresAt <= now) {
      for (const slot of [0, 1]) {
        const sock = this.playerSocket(slot);
        if (!sock) continue;
        sendJson(sock, { type: 'error', reason: 'room-expired' });
        try {
          sock.close(1000, 'room-expired');
        } catch {
          // Ignore
        }
      }
      await this.deleteRoom();
      return;
    }

    if (changed) {
      await this.saveRoom(room);
    }
    await this.scheduleNextDeadlineAlarm(room);
  }
}
