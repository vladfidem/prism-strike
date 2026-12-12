import os from 'node:os';

export function isPrivateLanIpv4(address) {
  return (
    address.startsWith('192.168.') ||
    address.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(address)
  );
}

function isLoopbackHost(host) {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function isLocalHost(host) {
  return isLoopbackHost(host) || isPrivateLanIpv4(host) || host.endsWith('.local');
}

function parseHostHeader(rawHeader) {
  const first = String(rawHeader || '').split(',')[0].trim();
  if (!first) return { host: '', port: '' };
  if (first.startsWith('[')) {
    const closeIdx = first.indexOf(']');
    if (closeIdx >= 0) {
      const host = first.slice(0, closeIdx + 1);
      const rest = first.slice(closeIdx + 1);
      const port = rest.startsWith(':') ? rest.slice(1) : '';
      return { host, port };
    }
  }
  const colonIdx = first.lastIndexOf(':');
  if (colonIdx > 0 && !first.includes(']')) {
    return { host: first.slice(0, colonIdx), port: first.slice(colonIdx + 1) };
  }
  return { host: first, port: '' };
}

export function normalizePublicUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) return '';
  try {
    const u = new URL(trimmed);
    return u.origin;
  } catch {
    return '';
  }
}

export function getLocalLanIp() {
  const interfaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue;
      candidates.push({
        name,
        address: info.address,
        score: (isPrivateLanIpv4(info.address) ? 10 : 1) + (/^(en|wlan|wl)/i.test(name) ? 5 : 0),
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address ?? null;
}

export function buildLanOrigin(req, fallbackPort, options = {}) {
  const lanIp = options.lanIp !== undefined ? options.lanIp : getLocalLanIp();
  const publicUrl = normalizePublicUrl(options.publicUrl ?? process.env.PUBLIC_URL ?? '');
  if (publicUrl) {
    return {
      ip: lanIp,
      origin: publicUrl,
      isPublic: true,
    };
  }

  const forwardedHost = req.headers?.['x-forwarded-host'];
  const hostHeader = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) || req.headers?.host || `localhost:${fallbackPort || 3000}`;

  const forwardedProtoRaw = req.headers?.['x-forwarded-proto'];
  const forwardedProto = (Array.isArray(forwardedProtoRaw) ? forwardedProtoRaw[0] : forwardedProtoRaw || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isTls = Boolean(req.socket && 'encrypted' in req.socket && req.socket.encrypted);
  const proto = forwardedProto === 'https' || isTls ? 'https' : 'http';

  const { host: rawHost, port: rawPort } = parseHostHeader(hostHeader);
  const loopback = isLoopbackHost(rawHost);
  const local = isLocalHost(rawHost);
  const resolvedHost = loopback && lanIp ? lanIp : rawHost || lanIp || 'localhost';

  // Critical fix for reverse proxies / ngrok: never append internal fallbackPort to external hosts
  let port = rawPort;
  if (!port) {
    if (local && fallbackPort) {
      port = String(fallbackPort);
    } else {
      port = proto === 'https' ? '443' : '80';
    }
  }

  const portSuffix = (proto === 'http' && port === '80') || (proto === 'https' && port === '443') ? '' : `:${port}`;
  return {
    ip: lanIp,
    origin: `${proto}://${resolvedHost}${portSuffix}`,
    isPublic: !local,
  };
}
