import { DurableObject } from 'cloudflare:workers';
import { isValidPlayerId } from '../src/game/elo.mjs';
import {
  BOARD_SIZE,
  QUICK_EMOTES,
  createMatchState,
  forfeitMatch,
  performAction,
  pickAutoShotCoord,
  setPlayerFleet,
  toClientView,
} from '../src/game/engine.mjs';
import { createD1ProfileStore } from './d1-store.mjs';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_MSG_BYTES = 64 * 1024;
export const RECONNECT_GRACE_MS = 25_000;
export const IDLE_ROOM_TTL_MS = 15 * 60_000;
export const TURN_TIME_MS = 30_000;
export const MAX_CONSECUTIVE_TIMEOUTS = 2;
export const EMOTE_COOLDOWN_MS = 2_500;

export function computeNextAlarmTime(room) {
  const candidates = [];
  if (Array.isArray(room?.disconnectDeadlines)) {
    for (const d of room.disconnectDeadlines) {
      if (typeof d === 'number') candidates.push(d);
    }
  }
  if (typeof room?.turnDeadlineAt === 'number') {
    candidates.push(room.turnDeadlineAt);
  }
  if (typeof room?.idleExpiresAt === 'number') {
    candidates.push(room.idleExpiresAt);
  }
  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

function getTurnTimerFields(room, now = Date.now()) {
  if (room?.match?.phase === 'battle' && typeof room.turnDeadlineAt === 'number') {
    return {
      turnRemainingMs: Math.max(0, room.turnDeadlineAt - now),
      turnDurationMs: TURN_TIME_MS,
    };
  }
  return {
    turnRemainingMs: null,
    turnDurationMs: TURN_TIME_MS,
  };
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
      return jsonResponse({ ok: true, runtime: 'cloudflare-workers', d1: Boolean(env.DB) });
    }

    if (url.pathname === '/api/profile/sync' && request.method === 'POST') {
      if (!env.DB) return jsonResponse({ ok: false, reason: 'db-unconfigured' }, { status: 503 });
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, reason: 'invalid-json' }, { status: 400 });
      }
      const res = await createD1ProfileStore(env.DB).syncProfile(body);
      return jsonResponse(res, { status: res.ok ? 200 : res.status });
    }

    if (url.pathname === '/api/profile/nickname' && request.method === 'POST') {
      if (!env.DB) return jsonResponse({ ok: false, reason: 'db-unconfigured' }, { status: 503 });
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, reason: 'invalid-json' }, { status: 400 });
      }
      const res = await createD1ProfileStore(env.DB).claimNickname(body?.playerId, body?.nickname);
      return jsonResponse(res, { status: res.ok ? 200 : res.status });
    }

    if (url.pathname === '/api/profile/link' && request.method === 'POST') {
      if (!env.DB) return jsonResponse({ ok: false, reason: 'db-unconfigured' }, { status: 503 });
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, reason: 'invalid-json' }, { status: 400 });
      }
      const res = await createD1ProfileStore(env.DB).linkBySyncCode(body?.syncCode);
      return jsonResponse(res, { status: res.ok ? 200 : res.status });
    }

    if (url.pathname === '/api/leaderboard' && request.method === 'GET') {
      if (!env.DB) return jsonResponse({ ok: false, reason: 'db-unconfigured' }, { status: 503 });
      const tab = url.searchParams.get('tab') === 'daily' ? 'daily' : 'elo';
      const dateKey = url.searchParams.get('date') ?? '';
      const playerId = url.searchParams.get('pid') ?? '';
      const res = await createD1ProfileStore(env.DB).getLeaderboard({ tab, dateKey, playerId });
      return jsonResponse(res, { status: res.ok ? 200 : res.status });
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
      if (action === 'quickmatch') {
        const overdriveEnabled = url.searchParams.get('overdrive') === '1';
        const queueName = overdriveEnabled ? 'overdrive' : 'classic';
        const stub = env.MATCHMAKER.getByName(queueName);
        return stub.fetch(request);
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
  lastEmoteAt = [0, 0];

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
    const timer = getTurnTimerFields(room);
    const names = Array.isArray(room.playerNames) ? room.playerNames : [null, null];
    for (const idx of [0, 1]) {
      const sock = this.playerSocket(idx);
      if (!sock) continue;
      sendJson(sock, {
        type: 'state',
        code: room.code,
        connectedCount: count,
        state: toClientView(room.match, idx),
        opponentName: names[idx === 0 ? 1 : 0] ?? null,
        ...timer,
      });
    }
  }

  async attachPlayerIdentity(room, slot, rawPid) {
    if (!Array.isArray(room.playerIds)) room.playerIds = [null, null];
    if (!Array.isArray(room.playerNames)) room.playerNames = [null, null];
    if (!isValidPlayerId(rawPid)) return;
    room.playerIds[slot] = rawPid;
    if (this.env?.DB) {
      try {
        room.playerNames[slot] = await createD1ProfileStore(this.env.DB).getPlayerCallsign(rawPid);
      } catch {
        // Non-fatal: keep match playable even if D1 read fails
      }
    }
  }

  async settleMatchEloIfNeeded(room) {
    if (room.eloRecorded || room.match?.phase !== 'finished' || room.match.winner === null) return;
    if (!this.env?.DB) return;
    const ids = Array.isArray(room.playerIds) ? room.playerIds : [null, null];
    const winnerSlot = room.match.winner;
    const loserSlot = winnerSlot === 0 ? 1 : 0;
    const winnerPid = ids[winnerSlot];
    const loserPid = ids[loserSlot];
    if (!isValidPlayerId(winnerPid) || !isValidPlayerId(loserPid) || winnerPid === loserPid) return;
    room.eloRecorded = true;
    try {
      const res = await createD1ProfileStore(this.env.DB).recordOnlineMatchElo(winnerPid, loserPid);
      if (!res) return;
      const winSock = this.playerSocket(winnerSlot);
      const loseSock = this.playerSocket(loserSlot);
      if (winSock) sendJson(winSock, { type: 'elo_updated', ...res.winner });
      if (loseSock) sendJson(loseSock, { type: 'elo_updated', ...res.loser });
    } catch {
      // Non-fatal: do not disrupt endgame flow on D1 error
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

    // Internal Matchmaker initialization: pre-provisions both session tokens with a 25s connect window
    if (request.method === 'POST' && url.pathname === '/init') {
      if (room && (this.playerSocket(0) || this.playerSocket(1) || room.disconnectDeadlines.some((d) => typeof d === 'number'))) {
        return new Response('Room already active', { status: 409 });
      }
      const overdriveEnabled = url.searchParams.get('overdrive') === '1';
      const now = Date.now();
      const tok0 = generateSessionToken();
      const tok1 = generateSessionToken();
      room = {
        code,
        tokens: [tok0, tok1],
        playerIds: [null, null],
        playerNames: [null, null],
        eloRecorded: false,
        disconnectDeadlines: [now + RECONNECT_GRACE_MS, now + RECONNECT_GRACE_MS],
        rematch: [false, false],
        consecutiveTimeouts: [0, 0],
        turnDeadlineAt: null,
        idleExpiresAt: now + IDLE_ROOM_TTL_MS,
        match: createMatchState({ mode: 'lan', overdriveEnabled, quickBattle: false }),
      };
      await this.saveRoom(room);
      await this.scheduleNextDeadlineAlarm(room);
      return jsonResponse({ code, tokens: [tok0, tok1], overdriveEnabled });
    }

    if (action === 'create') {
      if (room && (this.playerSocket(0) || this.playerSocket(1))) {
        return new Response('Room already active', { status: 409 });
      }
      const overdriveEnabled = url.searchParams.get('overdrive') === '1';
      const token = generateSessionToken();
      room = {
        code,
        tokens: [token, null],
        playerIds: [null, null],
        playerNames: [null, null],
        eloRecorded: false,
        disconnectDeadlines: [null, null],
        rematch: [false, false],
        consecutiveTimeouts: [0, 0],
        turnDeadlineAt: null,
        idleExpiresAt: Date.now() + IDLE_ROOM_TTL_MS,
        match: createMatchState({ mode: 'lan', overdriveEnabled, quickBattle: false }),
      };
      await this.attachPlayerIdentity(room, 0, url.searchParams.get('pid'));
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
      if (!Array.isArray(room.consecutiveTimeouts)) room.consecutiveTimeouts = [0, 0];
      room.consecutiveTimeouts[openSlot] = 0;
      await this.attachPlayerIdentity(room, openSlot, url.searchParams.get('pid'));
      this.touchIdleExpiry(room);

      this.ctx.acceptWebSocket(server, [`p${openSlot}`]);
      const count = this.connectedCount();
      if (room.match.phase === 'battle' && count === 2 && typeof room.turnDeadlineAt !== 'number') {
        room.turnDeadlineAt = Date.now() + TURN_TIME_MS;
      }
      await this.saveRoom(room);
      await this.scheduleNextDeadlineAlarm(room);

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
      await this.attachPlayerIdentity(room, slot, url.searchParams.get('pid'));
      this.touchIdleExpiry(room);

      this.ctx.acceptWebSocket(server, [`p${slot}`]);
      const count = this.connectedCount();
      if (room.match.phase === 'battle' && count === 2 && typeof room.turnDeadlineAt !== 'number') {
        room.turnDeadlineAt = Date.now() + TURN_TIME_MS;
      }
      await this.saveRoom(room);
      await this.scheduleNextDeadlineAlarm(room);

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
      this.broadcastState(room);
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
      if (res.started) {
        room.consecutiveTimeouts = [0, 0];
        room.turnDeadlineAt = Date.now() + TURN_TIME_MS;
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
      if (!Array.isArray(room.consecutiveTimeouts)) room.consecutiveTimeouts = [0, 0];
      room.consecutiveTimeouts[slot] = 0;
      room.turnDeadlineAt = room.match.phase === 'battle' ? Date.now() + TURN_TIME_MS : null;
      this.touchIdleExpiry(room);
      await this.saveRoom(room);
      await this.scheduleNextDeadlineAlarm(room);
      if (peer) sendJson(peer, { type: 'ghost_cursor', coord: null });
      const timer = getTurnTimerFields(room);
      for (const idx of [0, 1]) {
        const sock = this.playerSocket(idx);
        if (!sock) continue;
        sendJson(sock, {
          type: 'action_resolved',
          code: room.code,
          result,
          state: toClientView(room.match, idx),
          ...timer,
        });
      }
      if (room.match.phase === 'finished') {
        await this.settleMatchEloIfNeeded(room);
        await this.saveRoom(room);
      }
      return;
    }

    if (msg.type === 'emote') {
      if (typeof msg.emoteId !== 'string' || !QUICK_EMOTES.includes(msg.emoteId)) return;
      const now = Date.now();
      if (now - this.lastEmoteAt[slot] < EMOTE_COOLDOWN_MS) return;
      this.lastEmoteAt[slot] = now;
      for (const idx of [0, 1]) {
        const sock = this.playerSocket(idx);
        if (!sock) continue;
        sendJson(sock, {
          type: 'emote',
          code: room.code,
          emoteId: msg.emoteId,
          fromPlayer: slot,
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
        room.consecutiveTimeouts = [0, 0];
        room.turnDeadlineAt = null;
        room.eloRecorded = false;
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
    room.turnDeadlineAt = null;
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
    room.turnDeadlineAt = null;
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

    if (
      room.match?.phase === 'battle' &&
      typeof room.turnDeadlineAt === 'number' &&
      room.turnDeadlineAt <= now
    ) {
      if (this.connectedCount() < 2) {
        room.turnDeadlineAt = null;
        changed = true;
      } else {
        const activeSlot = room.match.activePlayer;
        if (!Array.isArray(room.consecutiveTimeouts)) room.consecutiveTimeouts = [0, 0];
        room.consecutiveTimeouts[activeSlot] += 1;
        changed = true;

        if (room.consecutiveTimeouts[activeSlot] >= MAX_CONSECUTIVE_TIMEOUTS) {
          forfeitMatch(room.match, activeSlot);
          room.turnDeadlineAt = null;
          this.touchIdleExpiry(room);
          for (const idx of [0, 1]) {
            const sock = this.playerSocket(idx);
            if (!sock) continue;
            sendJson(sock, {
              type: 'turn_timeout',
              code: room.code,
              playerIndex: activeSlot,
              forfeited: true,
              state: toClientView(room.match, idx),
              turnRemainingMs: null,
              turnDurationMs: TURN_TIME_MS,
            });
          }
          await this.settleMatchEloIfNeeded(room);
        } else {
          const defenderSlot = activeSlot === 0 ? 1 : 0;
          const coord = pickAutoShotCoord(room.match.players[defenderSlot].board);
          const result = coord
            ? performAction(room.match, activeSlot, { kind: 'fire', row: coord.row, col: coord.col })
            : { ok: false };
          room.turnDeadlineAt = room.match.phase === 'battle' ? now + TURN_TIME_MS : null;
          this.touchIdleExpiry(room);
          if (result.ok) {
            const timer = getTurnTimerFields(room, now);
            for (const idx of [0, 1]) {
              const sock = this.playerSocket(idx);
              if (!sock) continue;
              sendJson(sock, { type: 'ghost_cursor', coord: null });
              sendJson(sock, {
                type: 'action_resolved',
                code: room.code,
                result,
                autoFired: true,
                state: toClientView(room.match, idx),
                ...timer,
              });
            }
            if (room.match.phase === 'finished') {
              await this.settleMatchEloIfNeeded(room);
            }
          }
        }
      }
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

/**
 * Global Quick Matchmaking queue Durable Object (one instance per rule set: classic / overdrive).
 * Pairs two waiting WebSockets, pre-initializes a PrismRoom with two session tokens, and hands both
 * clients their room code + token so they connect immediately with zero create/join race.
 */
export class Matchmaker extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    const overdriveEnabled = url.searchParams.get('overdrive') === '1';

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const existing = this.ctx.getWebSockets('waiting');
    let matchedPeer = null;
    for (const candidate of existing) {
      if (candidate.readyState === 1 || candidate.readyState === undefined) {
        matchedPeer = candidate;
        break;
      }
    }

    if (matchedPeer) {
      this.ctx.acceptWebSocket(server, ['matched']);
      let initData = null;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const code = generateRoomCode();
        const stub = this.env.ROOMS.getByName(code);
        const res = await stub.fetch(
          new Request(`https://room.internal/init?code=${code}&overdrive=${overdriveEnabled ? '1' : '0'}`, {
            method: 'POST',
          }),
        );
        if (res.ok) {
          initData = await res.json();
          break;
        }
      }

      if (!initData) {
        sendJson(server, { type: 'error', reason: 'matchmaking-unavailable' });
        try {
          server.close(1011, 'matchmaking-unavailable');
        } catch {
          // Ignore
        }
        return new Response(null, { status: 101, webSocket: client });
      }

      const { code, tokens } = initData;
      let peerDelivered = false;
      try {
        matchedPeer.send(
          JSON.stringify({
            type: 'match_found',
            code,
            token: tokens[0],
            playerIndex: 0,
            overdriveEnabled,
          }),
        );
        peerDelivered = true;
        matchedPeer.close(1000, 'matched');
      } catch {
        // Peer socket dropped just before match delivery
      }

      if (!peerDelivered) {
        // Fall back to waiting if the stale peer couldn't receive match_found
        sendJson(server, { type: 'error', reason: 'match-retry' });
        try {
          server.close(1012, 'match-retry');
        } catch {
          // Ignore
        }
        return new Response(null, { status: 101, webSocket: client });
      }

      sendJson(server, {
        type: 'match_found',
        code,
        token: tokens[1],
        playerIndex: 1,
        overdriveEnabled,
      });
      try {
        server.close(1000, 'matched');
      } catch {
        // Ignore
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    this.ctx.acceptWebSocket(server, ['waiting']);
    sendJson(server, { type: 'queue_waiting', overdriveEnabled });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 4096) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'ping') {
      sendJson(ws, { type: 'pong', ts: typeof msg.ts === 'number' ? msg.ts : Date.now() });
      return;
    }
    if (msg.type === 'cancel_queue' || msg.type === 'leave') {
      try {
        ws.close(1000, 'cancelled');
      } catch {
        // Ignore
      }
    }
  }

  async webSocketClose() {
    // Hibernation API automatically removes closed sockets from getWebSockets('waiting')
  }

  async webSocketError() {
    // Ignore errored queue socket
  }
}
