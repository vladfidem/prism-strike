import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createLanHub } from '../server/room-hub.mjs';
import { generateRandomFleet } from '../src/game/engine.mjs';

function openClient(
  port: number,
  query = '',
): Promise<{ ws: WebSocket; nextMessage: (predicate?: (m: Record<string, unknown>) => boolean) => Promise<Record<string, unknown>> }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws${query}`);
    const queue: Array<Record<string, unknown>> = [];
    const waiters: Array<{ fn: (m: Record<string, unknown>) => boolean; resolve: (m: Record<string, unknown>) => void }> = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as Record<string, unknown>;
      const idx = waiters.findIndex((w) => w.fn(msg));
      if (idx >= 0) {
        const [waiter] = waiters.splice(idx, 1);
        waiter!.resolve(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.on('open', () => {
      resolve({
        ws,
        nextMessage: (predicate = () => true) => {
          const found = queue.findIndex(predicate);
          if (found >= 0) {
            return Promise.resolve(queue.splice(found, 1)[0]!);
          }
          return new Promise((res) => {
            waiters.push({ fn: predicate, resolve: res });
          });
        },
      });
    });
    ws.on('error', reject);
  });
}

describe('LAN WebSocket room hub', () => {
  let server: http.Server | null = null;
  let hub: ReturnType<typeof createLanHub> | null = null;
  const openSockets: WebSocket[] = [];

  afterEach(async () => {
    for (const s of openSockets.splice(0)) {
      s.terminate();
    }
    if (hub) await hub.close();
    if (server) {
      await new Promise<void>((res) => server!.close(() => res()));
    }
    hub = null;
    server = null;
  });

  it('creates a 4-letter room, sanitizes opponent fleets, relays ghost reticle, and resolves shots', async () => {
    hub = createLanHub();
    server = http.createServer((req, res) => {
      void hub!.handleApiRequest(req, res, 0);
    });
    hub.attach(server);
    await new Promise<void>((res) => server!.listen(0, '127.0.0.1', () => res()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port');
    const port = address.port;

    const host = await openClient(port);
    const guest = await openClient(port);
    openSockets.push(host.ws, guest.ws);

    host.ws.send(JSON.stringify({ type: 'create', overdriveEnabled: true }));
    const created = await host.nextMessage((m) => m.type === 'room_created');
    expect(created.code).toMatch(/^[A-Z]{4}$/);

    guest.ws.send(JSON.stringify({ type: 'join', code: created.code }));
    const joined = await guest.nextMessage((m) => m.type === 'room_joined');
    expect(joined.playerIndex).toBe(1);

    host.ws.send(JSON.stringify({ type: 'submit_fleet', resonators: generateRandomFleet() }));
    guest.ws.send(JSON.stringify({ type: 'submit_fleet', resonators: generateRandomFleet() }));

    const hostBattle = await host.nextMessage(
      (m) => m.type === 'state' && (m.state as { phase: string }).phase === 'battle',
    );
    const enemyView = (hostBattle.state as { enemy: { resonators: unknown[] } }).enemy;
    expect(enemyView.resonators).toHaveLength(0);

    // Ghost cursor relayed from active player (host) to guest
    host.ws.send(JSON.stringify({ type: 'hover', coord: { row: 3, col: 7 } }));
    const ghost = await guest.nextMessage((m) => m.type === 'ghost_cursor');
    expect(ghost.coord).toEqual({ row: 3, col: 7 });

    // Host shoots and both peers receive action_resolved
    host.ws.send(JSON.stringify({ type: 'action', action: { kind: 'fire', row: 0, col: 0 } }));
    const [hostRes, guestRes] = await Promise.all([
      host.nextMessage((m) => m.type === 'action_resolved'),
      guest.nextMessage((m) => m.type === 'action_resolved'),
    ]);
    expect((hostRes.result as { ok: boolean }).ok).toBe(true);
    expect((guestRes.result as { ok: boolean }).ok).toBe(true);
  });

  it('answers application ping/pong and supports grace-period session resume after disconnect', async () => {
    hub = createLanHub({ heartbeatMs: 0, reconnectGraceMs: 2500 });
    server = http.createServer((req, res) => {
      void hub!.handleApiRequest(req, res, 0);
    });
    hub.attach(server);
    await new Promise<void>((res) => server!.listen(0, '127.0.0.1', () => res()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port');
    const port = address.port;

    const host = await openClient(port);
    const guest = await openClient(port);
    openSockets.push(host.ws, guest.ws);

    // Ping / pong heartbeat
    host.ws.send(JSON.stringify({ type: 'ping', ts: 12345 }));
    const pong = await host.nextMessage((m) => m.type === 'pong');
    expect(pong.ts).toBe(12345);

    host.ws.send(JSON.stringify({ type: 'create', overdriveEnabled: false }));
    const created = await host.nextMessage((m) => m.type === 'room_created');
    const code = String(created.code);

    guest.ws.send(JSON.stringify({ type: 'join', code }));
    const joined = await guest.nextMessage((m) => m.type === 'room_joined');
    const guestToken = String(joined.sessionToken);
    expect(guestToken.length).toBeGreaterThan(8);

    // Guest drops abruptly without sending 'leave'
    guest.ws.terminate();
    const reconnectingNotice = await host.nextMessage((m) => m.type === 'peer_reconnecting');
    expect(reconnectingNotice.code).toBe(code);

    // Guest reconnects using sessionToken within grace window
    const guest2 = await openClient(port);
    openSockets.push(guest2.ws);
    guest2.ws.send(JSON.stringify({ type: 'resume', code, sessionToken: guestToken }));

    const [resumed, peerBack, restoredState] = await Promise.all([
      guest2.nextMessage((m) => m.type === 'room_resumed'),
      host.nextMessage((m) => m.type === 'peer_reconnected'),
      guest2.nextMessage((m) => m.type === 'state'),
    ]);
    expect(resumed.playerIndex).toBe(1);
    expect(peerBack.code).toBe(code);
    expect((restoredState.state as { viewerIndex: number }).viewerIndex).toBe(1);
  });

  it('supports Cloudflare-compatible URL query handshakes (create, join, resume)', async () => {
    hub = createLanHub({ heartbeatMs: 0, reconnectGraceMs: 2500 });
    server = http.createServer((req, res) => {
      void hub!.handleApiRequest(req, res, 0);
    });
    hub.attach(server);
    await new Promise<void>((res) => server!.listen(0, '127.0.0.1', () => res()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port');
    const port = address.port;

    const host = await openClient(port, '?action=create&overdrive=1');
    openSockets.push(host.ws);
    const created = await host.nextMessage((m) => m.type === 'room_created');
    const code = String(created.code);
    expect(code).toMatch(/^[A-Z]{4}$/);
    expect(created.overdriveEnabled).toBe(true);

    const guest = await openClient(port, `?action=join&code=${code}`);
    openSockets.push(guest.ws);
    const joined = await guest.nextMessage((m) => m.type === 'room_joined');
    const token = String(joined.sessionToken);
    expect(joined.playerIndex).toBe(1);

    guest.ws.terminate();
    await host.nextMessage((m) => m.type === 'peer_reconnecting');

    const guest2 = await openClient(port, `?action=resume&code=${code}&token=${token}`);
    openSockets.push(guest2.ws);
    const resumed = await guest2.nextMessage((m) => m.type === 'room_resumed');
    expect(resumed.playerIndex).toBe(1);
  });

  it('keeps the room open when a player leaves or drops so another player can join and continue the match', async () => {
    hub = createLanHub({ heartbeatMs: 0, reconnectGraceMs: 2500 });
    server = http.createServer((req, res) => {
      void hub!.handleApiRequest(req, res, 0);
    });
    hub.attach(server);
    await new Promise<void>((res) => server!.listen(0, '127.0.0.1', () => res()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port');
    const port = address.port;

    const host = await openClient(port, '?action=create&overdrive=1');
    openSockets.push(host.ws);
    const created = await host.nextMessage((m) => m.type === 'room_created');
    const code = String(created.code);

    const guestA = await openClient(port, `?action=join&code=${code}`);
    openSockets.push(guestA.ws);
    await guestA.nextMessage((m) => m.type === 'room_joined');

    // Lock fleets and fire one shot so match is mid-battle
    host.ws.send(JSON.stringify({ type: 'submit_fleet', resonators: generateRandomFleet() }));
    guestA.ws.send(JSON.stringify({ type: 'submit_fleet', resonators: generateRandomFleet() }));
    await Promise.all([
      host.nextMessage((m) => m.type === 'state' && (m.state as { phase: string }).phase === 'battle'),
      guestA.nextMessage((m) => m.type === 'state' && (m.state as { phase: string }).phase === 'battle'),
    ]);

    host.ws.send(JSON.stringify({ type: 'action', action: { kind: 'fire', row: 0, col: 0 } }));
    await Promise.all([
      host.nextMessage((m) => m.type === 'action_resolved'),
      guestA.nextMessage((m) => m.type === 'action_resolved'),
    ]);

    // Scenario A: Guest A explicitly leaves -> host gets peer_left, room stays open for replacement Guest B
    guestA.ws.send(JSON.stringify({ type: 'leave' }));
    const leftMsg = await host.nextMessage((m) => m.type === 'peer_left');
    expect(leftMsg.code).toBe(code);

    const guestB = await openClient(port, `?action=join&code=${code}`);
    openSockets.push(guestB.ws);
    const [joinedB, hostPeerJoined, stateB] = await Promise.all([
      guestB.nextMessage((m) => m.type === 'room_joined'),
      host.nextMessage((m) => m.type === 'peer_joined'),
      guestB.nextMessage((m) => m.type === 'state'),
    ]);
    expect(joinedB.playerIndex).toBe(1);
    expect(hostPeerJoined.connectedCount).toBe(2);
    const viewB = stateB.state as { phase: string; self: { shots: Record<string, string> } };
    expect(viewB.phase).toBe('battle');
    expect(viewB.self.shots['0,0']).toBeDefined();

    // Scenario B: Guest B drops abruptly -> Guest C can immediately take over the disconnected slot by code
    guestB.ws.terminate();
    await host.nextMessage((m) => m.type === 'peer_reconnecting');

    const guestC = await openClient(port, `?action=join&code=${code}`);
    openSockets.push(guestC.ws);
    const joinedC = await guestC.nextMessage((m) => m.type === 'room_joined');
    expect(joinedC.playerIndex).toBe(1);
  });
});
