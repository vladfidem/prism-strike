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

  it('pairs two players via quickmatch queue by overdrive mode and relays emotes with cooldown', async () => {
    hub = createLanHub({ heartbeatMs: 0, reconnectGraceMs: 2500 });
    server = http.createServer((req, res) => {
      void hub!.handleApiRequest(req, res, 0);
    });
    hub.attach(server);
    await new Promise<void>((res) => server!.listen(0, '127.0.0.1', () => res()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected TCP port');
    const port = address.port;

    const q1 = await openClient(port, '?action=quickmatch&overdrive=1');
    const qClassic = await openClient(port, '?action=quickmatch&overdrive=0');
    openSockets.push(q1.ws, qClassic.ws);

    const w1 = await q1.nextMessage((m) => m.type === 'queue_waiting');
    const wClassic = await qClassic.nextMessage((m) => m.type === 'queue_waiting');
    expect(w1.overdriveEnabled).toBe(true);
    expect(wClassic.overdriveEnabled).toBe(false);

    // Second overdrive player matches with q1 (not qClassic)
    const q2 = await openClient(port, '?action=quickmatch&overdrive=1');
    openSockets.push(q2.ws);

    const [m1, m2] = await Promise.all([
      q1.nextMessage((m) => m.type === 'match_found'),
      q2.nextMessage((m) => m.type === 'match_found'),
    ]);
    expect(m1.code).toBe(m2.code);
    expect(m1.overdriveEnabled).toBe(true);
    expect(m1.token).not.toBe(m2.token);

    // Both resume into the pre-provisioned room immediately
    const p0 = await openClient(port, `?action=resume&code=${m1.code}&token=${m1.token}`);
    const p1 = await openClient(port, `?action=resume&code=${m2.code}&token=${m2.token}`);
    openSockets.push(p0.ws, p1.ws);

    const [s0, s1] = await Promise.all([
      p0.nextMessage((m) => m.type === 'state'),
      p1.nextMessage((m) => m.type === 'state'),
    ]);
    expect((s0.state as { phase: string }).phase).toBe('placement');
    expect((s1.state as { phase: string }).phase).toBe('placement');

    // Quick emote broadcast
    p0.ws.send(JSON.stringify({ type: 'emote', emoteId: 'incoming' }));
    const [e0, e1] = await Promise.all([
      p0.nextMessage((m) => m.type === 'emote'),
      p1.nextMessage((m) => m.type === 'emote'),
    ]);
    expect(e0.emoteId).toBe('incoming');
    expect(e1.fromPlayer).toBe(0);
  });

  it('auto-fires on battle turn timeout when a player goes AFK', async () => {
    // Dedicated fast-timer hub so the test finishes quickly without slowing down other tests
    const fastHub = createLanHub({ heartbeatMs: 0, reconnectGraceMs: 200, turnTimeMs: 90 });
    const fastServer = http.createServer();
    fastHub.attach(fastServer);
    await new Promise<void>((resolve) => fastServer.listen(0, '127.0.0.1', resolve));
    const fastAddr = fastServer.address();
    if (!fastAddr || typeof fastAddr === 'string') throw new Error('Expected TCP port');
    const fastPort = fastAddr.port;
    const fastSockets: WebSocket[] = [];

    try {
      const a = await openClient(fastPort, '?action=create&overdrive=0');
      fastSockets.push(a.ws);
      const created = await a.nextMessage((m) => m.type === 'room_created');
      const b = await openClient(fastPort, `?action=join&code=${created.code}`);
      fastSockets.push(b.ws);
      await b.nextMessage((m) => m.type === 'room_joined');

      a.ws.send(JSON.stringify({ type: 'submit_fleet', resonators: generateRandomFleet() }));
      b.ws.send(JSON.stringify({ type: 'submit_fleet', resonators: generateRandomFleet() }));

      const battleState = await a.nextMessage((m) => m.type === 'state' && (m.state as { phase: string }).phase === 'battle');
      expect(typeof battleState.turnRemainingMs).toBe('number');

      // Do not fire -> hub auto-fires after ~90ms
      const autoMsg = await a.nextMessage((m) => m.type === 'action_resolved' && m.autoFired === true);
      expect(autoMsg.autoFired).toBe(true);
    } finally {
      for (const s of fastSockets) {
        if (s.readyState === WebSocket.OPEN || s.readyState === WebSocket.CONNECTING) s.terminate();
      }
      await fastHub.close();
      await new Promise<void>((resolve) => fastServer.close(() => resolve()));
    }
  });
});
