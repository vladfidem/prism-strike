import { describe, expect, it } from 'vitest';
import { buildLanOrigin, normalizePublicUrl } from '../server/network.mjs';

describe('network origin resolution for LAN and HTTPS tunnels (ngrok)', () => {
  it('resolves loopback host to local LAN IP with fallback port', () => {
    const res = buildLanOrigin(
      { headers: { host: 'localhost:5173' }, socket: {} },
      5173,
      { lanIp: '192.168.1.42', publicUrl: '' },
    );
    expect(res).toEqual({
      ip: '192.168.1.42',
      origin: 'http://192.168.1.42:5173',
      isPublic: false,
    });
  });

  it('never appends internal fallbackPort to external HTTPS ngrok/proxy domains', () => {
    const res = buildLanOrigin(
      {
        headers: {
          host: 'prism-demo.ngrok-free.app',
          'x-forwarded-proto': 'https',
        },
        socket: {},
      },
      3000,
      { lanIp: '192.168.1.42', publicUrl: '' },
    );
    expect(res).toEqual({
      ip: '192.168.1.42',
      origin: 'https://prism-demo.ngrok-free.app',
      isPublic: true,
    });
  });

  it('prefers explicit PUBLIC_URL even when host accesses locally via localhost', () => {
    const res = buildLanOrigin(
      { headers: { host: 'localhost:3000' }, socket: {} },
      3000,
      { lanIp: '192.168.1.42', publicUrl: 'https://abc123.ngrok-free.app/' },
    );
    expect(res).toEqual({
      ip: '192.168.1.42',
      origin: 'https://abc123.ngrok-free.app',
      isPublic: true,
    });
  });

  it('respects x-forwarded-host behind proxies', () => {
    const res = buildLanOrigin(
      {
        headers: {
          host: '127.0.0.1:3000',
          'x-forwarded-host': 'play.prismstrike.dev',
          'x-forwarded-proto': 'https',
        },
        socket: {},
      },
      3000,
      { lanIp: '10.0.0.5', publicUrl: '' },
    );
    expect(res.origin).toBe('https://play.prismstrike.dev');
    expect(res.isPublic).toBe(true);
  });

  it('validates and normalizes public URLs safely', () => {
    expect(normalizePublicUrl('https://demo.ngrok-free.app///')).toBe('https://demo.ngrok-free.app');
    expect(normalizePublicUrl('not-a-url')).toBe('');
  });
});
