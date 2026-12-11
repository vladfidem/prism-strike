import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import {
  BOARD_SIZE,
  createMatchState,
  performAction,
  setPlayerFleet,
  toClientView,
} from '../src/game/engine.mjs';
import { buildLanOrigin } from './network.mjs';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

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

function sendJson(ws, payload) {
  if (ws && ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function createLanHub() {
  const rooms = new Map();
  const metaBySocket = new WeakMap();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  const broadcastState = (room) => {
    room.sockets.forEach((sock, idx) => {
      if (!sock) return;
      sendJson(sock, {
        type: 'state',
        code: room.code,
        connectedCount: room.sockets.filter(Boolean).length,
        state: toClientView(room.match, idx),
      });
    });
  };

  const leaveRoom = (ws) => {
    const meta = metaBySocket.get(ws);
    if (!meta) return;
    metaBySocket.delete(ws);
    const room = rooms.get(meta.code);
    if (!room) return;
    if (room.sockets[meta.playerIndex] === ws) {
      room.sockets[meta.playerIndex] = null;
      room.rematch[meta.playerIndex] = false;
    }
    const remaining = room.sockets[meta.playerIndex === 0 ? 1 : 0];
    if (remaining) {
      sendJson(remaining, { type: 'ghost_cursor', coord: null });
      sendJson(remaining, { type: 'peer_left', code: room.code });
    }
    if (!room.sockets[0] && !room.sockets[1]) {
      rooms.delete(room.code);
    }
  };

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        sendJson(ws, { type: 'error', reason: 'invalid-json' });
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'create') {
        leaveRoom(ws);
        const code = generateRoomCode(rooms);
        const overdriveEnabled = Boolean(msg.overdriveEnabled);
        const room = {
          code,
          sockets: [ws, null],
          rematch: [false, false],
          match: createMatchState({ mode: 'lan', overdriveEnabled, quickBattle: false }),
        };
        rooms.set(code, room);
        metaBySocket.set(ws, { code, playerIndex: 0 });
        sendJson(ws, {
          type: 'room_created',
          code,
          playerIndex: 0,
          overdriveEnabled,
          connectedCount: 1,
        });
        return;
      }

      if (msg.type === 'join') {
        leaveRoom(ws);
        const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
        const room = rooms.get(code);
        if (!room) {
          sendJson(ws, { type: 'error', reason: 'room-not-found' });
          return;
        }
        const openSlot = room.sockets[1] === null ? 1 : room.sockets[0] === null ? 0 : -1;
        if (openSlot === -1) {
          sendJson(ws, { type: 'error', reason: 'room-full' });
          return;
        }
        room.sockets[openSlot] = ws;
        room.rematch = [false, false];
        metaBySocket.set(ws, { code, playerIndex: openSlot });
        sendJson(ws, {
          type: 'room_joined',
          code,
          playerIndex: openSlot,
          overdriveEnabled: room.match.config.overdriveEnabled,
          connectedCount: 2,
        });
        const peer = room.sockets[openSlot === 0 ? 1 : 0];
        sendJson(peer, { type: 'peer_joined', code, connectedCount: 2 });
        broadcastState(room);
        return;
      }

      if (msg.type === 'leave') {
        leaveRoom(ws);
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
        sendJson(peer, { type: 'ghost_cursor', coord: null });
        room.sockets.forEach((sock, idx) => {
          if (!sock) return;
          sendJson(sock, {
            type: 'action_resolved',
            code: room.code,
            result,
            state: toClientView(room.match, idx),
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

    ws.on('close', () => leaveRoom(ws));
    ws.on('error', () => leaveRoom(ws));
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
    if (url.pathname !== '/api/lan-info') return false;

    const code = (url.searchParams.get('room') ?? '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    const { ip, origin } = buildLanOrigin(req, fallbackPort);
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
    res.end(JSON.stringify({ ip, origin, roomUrl, qrDataUrl }));
    return true;
  };

  const close = () =>
    new Promise((resolve) => {
      for (const client of wss.clients) {
        client.terminate();
      }
      rooms.clear();
      wss.close(() => resolve());
    });

  return { attach, handleUpgrade, handleApiRequest, close };
}
