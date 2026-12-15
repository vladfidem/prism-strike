import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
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
import { createMemoryProfileStore } from '../worker/d1-store.mjs';
import { buildLanOrigin } from './network.mjs';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_CONSECUTIVE_TIMEOUTS = 2;

function generateRoomCode(existing) {
  for (let i = 0; i < 200; i += 1) {
    let code = '';
    for (let j = 0; j < 4; j += 1) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!existing.has(code)) return code;
  }
  throw new Error('Exhausted room codes');
}

function generateSessionToken() {
  return crypto.randomBytes(12).toString('hex');
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += String(chunk);
      if (raw.length > 64 * 1024) {
        reject(new Error('body-too-large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('invalid-json'));
      }
    });
    req.on('error', reject);
  });
}

function sendHttpJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

export function createLanHub(options = {}) {
  const heartbeatMs = options.heartbeatMs ?? 25000;
  const reconnectGraceMs = options.reconnectGraceMs ?? 25000;
  const turnTimeMs = options.turnTimeMs ?? 30000;
  const emoteCooldownMs = options.emoteCooldownMs ?? 2500;
  const getPublicUrl = options.getPublicUrl ?? (() => process.env.PUBLIC_URL || '');

  const rooms = new Map();
  const metaBySocket = new WeakMap();
  const matchQueues = { classic: [], overdrive: [] };
  const profileStore = createMemoryProfileStore();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  const attachPlayerIdentity = async (room, slot, rawPid) => {
    if (!isValidPlayerId(rawPid)) return;
    room.playerIds[slot] = rawPid;
    room.playerNames[slot] = await profileStore.getPlayerCallsign(rawPid);
  };

  const settleMatchEloIfNeeded = async (room) => {
    if (room.eloRecorded || room.match.phase !== 'finished' || room.match.winner === null) return;
    const winnerSlot = room.match.winner;
    const loserSlot = winnerSlot === 0 ? 1 : 0;
    const winnerPid = room.playerIds[winnerSlot];
    const loserPid = room.playerIds[loserSlot];
    if (!isValidPlayerId(winnerPid) || !isValidPlayerId(loserPid) || winnerPid === loserPid) return;
    room.eloRecorded = true;
    const res = await profileStore.recordOnlineMatchElo(winnerPid, loserPid);
    if (!res) return;
    sendJson(room.sockets[winnerSlot], { type: 'elo_updated', ...res.winner });
    sendJson(room.sockets[loserSlot], { type: 'elo_updated', ...res.loser });
  };

  const removeFromQueues = (ws) => {
    for (const key of ['classic', 'overdrive']) {
      const idx = matchQueues[key].indexOf(ws);
      if (idx !== -1) matchQueues[key].splice(idx, 1);
    }
  };

  const clearTurnTimer = (room) => {
    if (room.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
    room.turnDeadlineAt = null;
  };

  const getTurnTimerFields = (room, now = Date.now()) => {
    if (room.match.phase === 'battle' && typeof room.turnDeadlineAt === 'number') {
      return {
        turnRemainingMs: Math.max(0, room.turnDeadlineAt - now),
        turnDurationMs: turnTimeMs,
      };
    }
    return {
      turnRemainingMs: null,
      turnDurationMs: turnTimeMs,
    };
  };

  const armTurnTimer = (room) => {
    clearTurnTimer(room);
    if (turnTimeMs <= 0 || room.match.phase !== 'battle') return;
    if (!room.sockets[0] || !room.sockets[1]) return;

    room.turnDeadlineAt = Date.now() + turnTimeMs;
    room.turnTimer = setTimeout(() => {
      room.turnTimer = null;
      room.turnDeadlineAt = null;
      if (room.match.phase !== 'battle' || !room.sockets[0] || !room.sockets[1]) return;

      const activeSlot = room.match.activePlayer;
      room.consecutiveTimeouts[activeSlot] += 1;

      if (room.consecutiveTimeouts[activeSlot] >= MAX_CONSECUTIVE_TIMEOUTS) {
        forfeitMatch(room.match, activeSlot);
        room.sockets.forEach((sock, idx) => {
          if (!sock) return;
          sendJson(sock, {
            type: 'turn_timeout',
            code: room.code,
            playerIndex: activeSlot,
            forfeited: true,
            state: toClientView(room.match, idx),
            turnRemainingMs: null,
            turnDurationMs: turnTimeMs,
          });
        });
        void settleMatchEloIfNeeded(room);
        return;
      }

      const defenderSlot = activeSlot === 0 ? 1 : 0;
      const coord = pickAutoShotCoord(room.match.players[defenderSlot].board);
      if (!coord) return;
      const result = performAction(room.match, activeSlot, { kind: 'fire', row: coord.row, col: coord.col });
      if (!result.ok) return;

      if (room.match.phase === 'battle') {
        armTurnTimer(room);
      }
      const timer = getTurnTimerFields(room);
      room.sockets.forEach((sock, idx) => {
        if (!sock) return;
        sendJson(sock, { type: 'ghost_cursor', coord: null });
        sendJson(sock, {
          type: 'action_resolved',
          code: room.code,
          result,
          autoFired: true,
          state: toClientView(room.match, idx),
          ...timer,
        });
      });
      if (room.match.phase === 'finished') {
        void settleMatchEloIfNeeded(room);
      }
    }, turnTimeMs);
    if (typeof room.turnTimer.unref === 'function') {
      room.turnTimer.unref();
    }
  };

  const clearDisconnectTimer = (room, idx) => {
    const timer = room.disconnectTimers[idx];
    if (timer) {
      clearTimeout(timer);
      room.disconnectTimers[idx] = null;
    }
  };

  const cleanupRoomIfEmpty = (room) => {
    const hasSocket = Boolean(room.sockets[0] || room.sockets[1]);
    const hasPendingReconnect = Boolean(room.disconnectTimers[0] || room.disconnectTimers[1]);
    if (!hasSocket && !hasPendingReconnect) {
      clearTurnTimer(room);
      rooms.delete(room.code);
    }
  };

  const broadcastState = (room) => {
    const connectedCount = room.sockets.filter(Boolean).length;
    const timer = getTurnTimerFields(room);
    room.sockets.forEach((sock, idx) => {
      if (!sock) return;
      sendJson(sock, {
        type: 'state',
        code: room.code,
        connectedCount,
        state: toClientView(room.match, idx),
        opponentName: room.playerNames[idx === 0 ? 1 : 0] ?? null,
        ...timer,
      });
    });
  };

  const removePlayerSlot = (room, idx, notifyPeer) => {
    clearDisconnectTimer(room, idx);
    clearTurnTimer(room);
    room.sockets[idx] = null;
    room.tokens[idx] = null;
    room.rematch[idx] = false;
    const remaining = room.sockets[idx === 0 ? 1 : 0];
    if (notifyPeer && remaining) {
      sendJson(remaining, { type: 'ghost_cursor', coord: null });
      sendJson(remaining, { type: 'peer_left', code: room.code });
    }
    cleanupRoomIfEmpty(room);
  };

  const leaveRoomImmediate = (ws) => {
    removeFromQueues(ws);
    const meta = metaBySocket.get(ws);
    if (!meta) return;
    metaBySocket.delete(ws);
    const room = rooms.get(meta.code);
    if (!room) return;
    if (room.sockets[meta.playerIndex] === ws) {
      removePlayerSlot(room, meta.playerIndex, true);
    }
  };

  const handleSocketDrop = (ws) => {
    removeFromQueues(ws);
    const meta = metaBySocket.get(ws);
    if (!meta) return;
    metaBySocket.delete(ws);
    const room = rooms.get(meta.code);
    if (!room) return;
    if (room.sockets[meta.playerIndex] !== ws) return;

    const idx = meta.playerIndex;
    clearTurnTimer(room);
    room.sockets[idx] = null;
    room.rematch[idx] = false;

    const peer = room.sockets[idx === 0 ? 1 : 0];
    if (peer) {
      sendJson(peer, { type: 'ghost_cursor', coord: null });
      sendJson(peer, { type: 'peer_reconnecting', code: room.code, graceMs: reconnectGraceMs });
    }

    clearDisconnectTimer(room, idx);
    room.disconnectTimers[idx] = setTimeout(() => {
      room.disconnectTimers[idx] = null;
      if (room.sockets[idx] === null) {
        removePlayerSlot(room, idx, true);
      }
    }, reconnectGraceMs);
    if (typeof room.disconnectTimers[idx].unref === 'function') {
      room.disconnectTimers[idx].unref();
    }
  };

  // Server-side WS ping/pong keeps ngrok and cloud proxies alive during idle turns
  const heartbeatInterval =
    heartbeatMs > 0
      ? setInterval(() => {
          for (const client of wss.clients) {
            if (client._prismAlive === false) {
              client.terminate();
              continue;
            }
            client._prismAlive = false;
            try {
              client.ping();
            } catch {
              client.terminate();
            }
          }
        }, heartbeatMs)
      : null;
  if (heartbeatInterval && typeof heartbeatInterval.unref === 'function') {
    heartbeatInterval.unref();
  }

  const handleCreate = (ws, overdriveEnabled, rawPid = null) => {
    leaveRoomImmediate(ws);
    const code = generateRoomCode(rooms);
    const token = generateSessionToken();
    const room = {
      code,
      sockets: [ws, null],
      tokens: [token, null],
      playerIds: [null, null],
      playerNames: [null, null],
      eloRecorded: false,
      disconnectTimers: [null, null],
      rematch: [false, false],
      consecutiveTimeouts: [0, 0],
      lastEmoteAt: [0, 0],
      turnTimer: null,
      turnDeadlineAt: null,
      match: createMatchState({ mode: 'lan', overdriveEnabled: Boolean(overdriveEnabled), quickBattle: false }),
    };
    rooms.set(code, room);
    metaBySocket.set(ws, { code, playerIndex: 0 });
    void attachPlayerIdentity(room, 0, rawPid);
    sendJson(ws, {
      type: 'room_created',
      code,
      playerIndex: 0,
      sessionToken: token,
      overdriveEnabled: Boolean(overdriveEnabled),
      connectedCount: 1,
    });
  };

  const handleQuickmatch = (ws, overdriveEnabled) => {
    leaveRoomImmediate(ws);
    const key = overdriveEnabled ? 'overdrive' : 'classic';
    const queue = matchQueues[key];
    while (queue.length > 0 && queue[0].readyState !== queue[0].OPEN) {
      queue.shift();
    }
    if (queue.length > 0) {
      const peer = queue.shift();
      const code = generateRoomCode(rooms);
      const tok0 = generateSessionToken();
      const tok1 = generateSessionToken();
      const room = {
        code,
        sockets: [null, null],
        tokens: [tok0, tok1],
        playerIds: [null, null],
        playerNames: [null, null],
        eloRecorded: false,
        disconnectTimers: [null, null],
        rematch: [false, false],
        consecutiveTimeouts: [0, 0],
        lastEmoteAt: [0, 0],
        turnTimer: null,
        turnDeadlineAt: null,
        match: createMatchState({ mode: 'lan', overdriveEnabled: Boolean(overdriveEnabled), quickBattle: false }),
      };
      rooms.set(code, room);
      for (const slot of [0, 1]) {
        room.disconnectTimers[slot] = setTimeout(() => {
          room.disconnectTimers[slot] = null;
          if (room.sockets[slot] === null) {
            removePlayerSlot(room, slot, true);
          }
        }, reconnectGraceMs);
        if (typeof room.disconnectTimers[slot].unref === 'function') {
          room.disconnectTimers[slot].unref();
        }
      }
      sendJson(peer, { type: 'match_found', code, token: tok0, playerIndex: 0, overdriveEnabled: Boolean(overdriveEnabled) });
      sendJson(ws, { type: 'match_found', code, token: tok1, playerIndex: 1, overdriveEnabled: Boolean(overdriveEnabled) });
      peer.close(1000, 'matched');
      ws.close(1000, 'matched');
      return;
    }
    queue.push(ws);
    sendJson(ws, { type: 'queue_waiting', overdriveEnabled: Boolean(overdriveEnabled) });
  };

  const handleJoin = async (ws, rawCode, rawPid = null) => {
    leaveRoomImmediate(ws);
    const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
    const room = rooms.get(code);
    if (!room) {
      sendJson(ws, { type: 'error', reason: 'room-not-found' });
      return;
    }
    // Prefer a fully open slot; if none, allow a player to take over a disconnected slot
    // immediately while the remaining player is still waiting in the room.
    const openSlot =
      room.sockets[1] === null && room.tokens[1] === null
        ? 1
        : room.sockets[0] === null && room.tokens[0] === null
          ? 0
          : room.sockets[1] === null
            ? 1
            : room.sockets[0] === null
              ? 0
              : -1;
    if (openSlot === -1) {
      sendJson(ws, { type: 'error', reason: 'room-full' });
      return;
    }
    const token = generateSessionToken();
    clearDisconnectTimer(room, openSlot);
    room.sockets[openSlot] = ws;
    room.tokens[openSlot] = token;
    room.rematch = [false, false];
    room.consecutiveTimeouts[openSlot] = 0;
    metaBySocket.set(ws, { code, playerIndex: openSlot });
    await attachPlayerIdentity(room, openSlot, rawPid);
    if (room.match.phase === 'battle' && room.sockets[0] && room.sockets[1] && !room.turnTimer) {
      armTurnTimer(room);
    }
    sendJson(ws, {
      type: 'room_joined',
      code,
      playerIndex: openSlot,
      sessionToken: token,
      overdriveEnabled: room.match.config.overdriveEnabled,
      connectedCount: room.sockets.filter(Boolean).length,
    });
    const peer = room.sockets[openSlot === 0 ? 1 : 0];
    sendJson(peer, { type: 'peer_joined', code, connectedCount: room.sockets.filter(Boolean).length });
    broadcastState(room);
  };

  const handleResume = async (ws, rawCode, rawToken, rawPid = null) => {
    leaveRoomImmediate(ws);
    const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
    const sessionToken = typeof rawToken === 'string' ? rawToken : '';
    const room = rooms.get(code);
    if (!room) {
      sendJson(ws, { type: 'error', reason: 'room-not-found' });
      return;
    }
    const slot = room.tokens.findIndex((t) => t !== null && t === sessionToken);
    if (slot === -1) {
      sendJson(ws, { type: 'error', reason: 'resume-failed' });
      return;
    }
    clearDisconnectTimer(room, slot);
    const prevSock = room.sockets[slot];
    if (prevSock && prevSock !== ws) {
      metaBySocket.delete(prevSock);
      prevSock.terminate();
    }
    room.sockets[slot] = ws;
    metaBySocket.set(ws, { code, playerIndex: slot });
    await attachPlayerIdentity(room, slot, rawPid);
    if (room.match.phase === 'battle' && room.sockets[0] && room.sockets[1] && !room.turnTimer) {
      armTurnTimer(room);
    }
    const connectedCount = room.sockets.filter(Boolean).length;
    sendJson(ws, {
      type: 'room_resumed',
      code,
      playerIndex: slot,
      sessionToken,
      overdriveEnabled: room.match.config.overdriveEnabled,
      connectedCount,
    });
    const peer = room.sockets[slot === 0 ? 1 : 0];
    if (peer) {
      sendJson(peer, { type: 'peer_reconnected', code, connectedCount });
    }
    broadcastState(room);
  };

  wss.on('connection', (ws, req) => {
    ws._prismAlive = true;
    ws.on('pong', () => {
      ws._prismAlive = true;
    });

    // Support URL query handshake (/ws?action=create|join|resume) for parity with Cloudflare Durable Objects
    if (req?.url) {
      const params = new URL(req.url, 'http://localhost').searchParams;
      const action = params.get('action');
      const pid = params.get('pid');
      if (action === 'create') {
        handleCreate(ws, params.get('overdrive') === '1', pid);
      } else if (action === 'quickmatch') {
        handleQuickmatch(ws, params.get('overdrive') === '1');
      } else if (action === 'join') {
        void handleJoin(ws, params.get('code') ?? '', pid);
      } else if (action === 'resume') {
        void handleResume(ws, params.get('code') ?? '', params.get('token') ?? '', pid);
      }
    }

    ws.on('message', (raw) => {
      ws._prismAlive = true;
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        sendJson(ws, { type: 'error', reason: 'invalid-json' });
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong', ts: typeof msg.ts === 'number' ? msg.ts : Date.now() });
        return;
      }

      if (msg.type === 'create') {
        handleCreate(ws, Boolean(msg.overdriveEnabled));
        return;
      }

      if (msg.type === 'quickmatch') {
        handleQuickmatch(ws, Boolean(msg.overdriveEnabled));
        return;
      }

      if (msg.type === 'cancel_queue') {
        removeFromQueues(ws);
        ws.close(1000, 'cancelled');
        return;
      }

      if (msg.type === 'join') {
        handleJoin(ws, msg.code);
        return;
      }

      if (msg.type === 'resume') {
        handleResume(ws, msg.code, msg.sessionToken);
        return;
      }

      if (msg.type === 'leave') {
        leaveRoomImmediate(ws);
        return;
      }

      const meta = metaBySocket.get(ws);
      if (!meta) {
        sendJson(ws, { type: 'error', reason: 'not-in-room' });
        return;
      }
      const room = rooms.get(meta.code);
      if (!room) return;
      const peer = room.sockets[meta.playerIndex === 0 ? 1 : 0];

      if (msg.type === 'submit_fleet') {
        const res = setPlayerFleet(room.match, meta.playerIndex, msg.resonators);
        if (!res.ok) {
          sendJson(ws, { type: 'error', reason: res.reason });
          return;
        }
        if (res.started) {
          room.consecutiveTimeouts = [0, 0];
          armTurnTimer(room);
        }
        broadcastState(room);
        return;
      }

      if (msg.type === 'action') {
        if (!msg.action || typeof msg.action !== 'object') {
          sendJson(ws, { type: 'error', reason: 'invalid-action' });
          return;
        }
        const result = performAction(room.match, meta.playerIndex, msg.action);
        if (!result.ok) {
          sendJson(ws, { type: 'error', reason: result.reason });
          return;
        }
        room.consecutiveTimeouts[meta.playerIndex] = 0;
        if (room.match.phase === 'battle') {
          armTurnTimer(room);
        } else {
          clearTurnTimer(room);
        }
        sendJson(peer, { type: 'ghost_cursor', coord: null });
        const timer = getTurnTimerFields(room);
        room.sockets.forEach((sock, idx) => {
          if (!sock) return;
          sendJson(sock, {
            type: 'action_resolved',
            code: room.code,
            result,
            state: toClientView(room.match, idx),
            ...timer,
          });
        });
        if (room.match.phase === 'finished') {
          void settleMatchEloIfNeeded(room);
        }
        return;
      }

      if (msg.type === 'emote') {
        if (typeof msg.emoteId !== 'string' || !QUICK_EMOTES.includes(msg.emoteId)) return;
        const now = Date.now();
        if (now - room.lastEmoteAt[meta.playerIndex] < emoteCooldownMs) return;
        room.lastEmoteAt[meta.playerIndex] = now;
        room.sockets.forEach((sock) => {
          if (!sock) return;
          sendJson(sock, {
            type: 'emote',
            code: room.code,
            emoteId: msg.emoteId,
            fromPlayer: meta.playerIndex,
          });
        });
        return;
      }

      if (msg.type === 'hover') {
        if (room.match.phase !== 'battle' || room.match.activePlayer !== meta.playerIndex) {
          return;
        }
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
        sendJson(peer, { type: 'ghost_cursor', coord });
        return;
      }

      if (msg.type === 'rematch') {
        if (room.match.phase !== 'finished') return;
        room.rematch[meta.playerIndex] = true;
        if (room.rematch[0] && room.rematch[1]) {
          room.rematch = [false, false];
          room.consecutiveTimeouts = [0, 0];
          room.eloRecorded = false;
          clearTurnTimer(room);
          room.match = createMatchState({
            mode: 'lan',
            overdriveEnabled: room.match.config.overdriveEnabled,
            quickBattle: false,
          });
          broadcastState(room);
        } else {
          sendJson(peer, { type: 'rematch_requested' });
        }
      }
    });

    ws.on('close', () => handleSocketDrop(ws));
    ws.on('error', () => handleSocketDrop(ws));
  });

  const handleUpgrade = (req, socket, head) => {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname !== '/ws') return false;
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
    return true;
  };

  const attach = (httpServer) => {
    httpServer.on('upgrade', (req, socket, head) => {
      handleUpgrade(req, socket, head);
    });
  };

  const handleApiRequest = async (req, res, fallbackPort) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/api/health') {
      sendHttpJson(res, 200, { ok: true, rooms: rooms.size, d1: true });
      return true;
    }

    if (url.pathname === '/api/profile/sync' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = await profileStore.syncProfile(body);
        sendHttpJson(res, result.ok ? 200 : result.status, result);
      } catch {
        sendHttpJson(res, 400, { ok: false, reason: 'invalid-json' });
      }
      return true;
    }

    if (url.pathname === '/api/profile/nickname' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = await profileStore.claimNickname(body?.playerId, body?.nickname);
        sendHttpJson(res, result.ok ? 200 : result.status, result);
      } catch {
        sendHttpJson(res, 400, { ok: false, reason: 'invalid-json' });
      }
      return true;
    }

    if (url.pathname === '/api/profile/link' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = await profileStore.linkBySyncCode(body?.syncCode);
        sendHttpJson(res, result.ok ? 200 : result.status, result);
      } catch {
        sendHttpJson(res, 400, { ok: false, reason: 'invalid-json' });
      }
      return true;
    }

    if (url.pathname === '/api/leaderboard' && req.method === 'GET') {
      const tab = url.searchParams.get('tab') === 'daily' ? 'daily' : 'elo';
      const dateKey = url.searchParams.get('date') ?? '';
      const playerId = url.searchParams.get('pid') ?? '';
      const result = await profileStore.getLeaderboard({ tab, dateKey, playerId });
      sendHttpJson(res, result.ok ? 200 : result.status, result);
      return true;
    }

    if (url.pathname !== '/api/lan-info') return false;

    const code = (url.searchParams.get('room') ?? '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    const { ip, origin, isPublic } = buildLanOrigin(req, fallbackPort, { publicUrl: getPublicUrl() });
    const roomUrl = code ? `${origin}/?room=${code}` : origin;
    const qrDataUrl = await QRCode.toDataURL(roomUrl, {
      margin: 2,
      width: 240,
      color: {
        dark: '#2ef2ff',
        light: '#091122',
      },
    });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ ip, origin, roomUrl, qrDataUrl, isPublic }));
    return true;
  };

  const close = () =>
    new Promise((resolve) => {
      if (heartbeatInterval) clearInterval(heartbeatInterval);
      for (const room of rooms.values()) {
        clearDisconnectTimer(room, 0);
        clearDisconnectTimer(room, 1);
        clearTurnTimer(room);
      }
      for (const client of wss.clients) {
        client.terminate();
      }
      rooms.clear();
      wss.close(() => resolve());
    });

  return { attach, handleUpgrade, handleApiRequest, close };
}
