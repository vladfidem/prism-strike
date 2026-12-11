import os from 'node:os';

function isPrivateLanIpv4(address) {
  return (
    address.startsWith('192.168.') ||
    address.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(address)
  );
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

export function buildLanOrigin(req, fallbackPort) {
  const lanIp = getLocalLanIp();
  const hostHeader = req.headers.host ?? `localhost:${fallbackPort}`;
  const isTls = Boolean(req.socket && 'encrypted' in req.socket && req.socket.encrypted);
  const proto = req.headers['x-forwarded-proto'] === 'https' || isTls ? 'https' : 'http';
  const [rawHost, rawPort] = hostHeader.split(':');
  const port = rawPort || String(fallbackPort || (proto === 'https' ? 443 : 80));
  const isLoopback = rawHost === 'localhost' || rawHost === '127.0.0.1' || rawHost === '::1';
  const resolvedHost = isLoopback && lanIp ? lanIp : rawHost;
  const portSuffix = (proto === 'http' && port === '80') || (proto === 'https' && port === '443') ? '' : `:${port}`;
  return {
    ip: lanIp,
    origin: `${proto}://${resolvedHost}${portSuffix}`,
  };
}
