import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getLocalLanIp, normalizePublicUrl } from './network.mjs';
import { createLanHub } from './room-hub.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_URL = normalizePublicUrl(process.env.PUBLIC_URL || '');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
};

const hub = createLanHub();

const server = http.createServer(async (req, res) => {
  try {
    if (await hub.handleApiRequest(req, res, PORT)) return;

    const url = new URL(req.url ?? '/', 'http://localhost');
    const relPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const candidate = path.resolve(DIST_DIR, `.${relPath}`);
    if (!candidate.startsWith(DIST_DIR)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    let filePath = candidate;
    try {
      const stat = await fs.stat(filePath);
      if (stat.isDirectory()) filePath = path.join(filePath, 'index.html');
    } catch {
      filePath = path.join(DIST_DIR, 'index.html');
    }

    const body = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream');
    res.end(body);
  } catch (err) {
    res.statusCode = 500;
    res.end(`Server error: ${err instanceof Error ? err.message : 'unknown'}`);
  }
});

hub.attach(server);

server.listen(PORT, '0.0.0.0', () => {
  const lanIp = getLocalLanIp();
  console.log(`\n  PRISM STRIKE server ready:`);
  console.log(`  Local:   http://localhost:${PORT}`);
  if (lanIp) {
    console.log(`  Wi-Fi:   http://${lanIp}:${PORT}`);
  }
  if (PUBLIC_URL) {
    console.log(`  Public:  ${PUBLIC_URL}`);
  }
  console.log('');
});
