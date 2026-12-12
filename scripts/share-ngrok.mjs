import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_INDEX = path.join(ROOT_DIR, 'dist', 'index.html');
const PORT = Number(process.env.PORT || 3000);
const FORCE_BUILD = process.argv.includes('--build');

function runCommand(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', cwd: ROOT_DIR, ...opts });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}`));
    });
  });
}

async function ensureBuilt() {
  if (!FORCE_BUILD) {
    try {
      await fs.access(DIST_INDEX);
      return;
    } catch {
      // Missing dist -> build now
    }
  }
  console.log('  Building PRISM STRIKE production bundle...');
  await runCommand('pnpm', ['build']);
}

async function pollNgrokPublicUrl(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch('http://127.0.0.1:4040/api/tunnels');
      if (res.ok) {
        const data = await res.json();
        const httpsTunnel = (data.tunnels || []).find(
          (t) => typeof t.public_url === 'string' && t.public_url.startsWith('https://'),
        );
        if (httpsTunnel?.public_url) {
          return httpsTunnel.public_url;
        }
      }
    } catch {
      // ngrok local inspection API not ready yet
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return null;
}

async function main() {
  await ensureBuilt();

  console.log(`\n  Starting ngrok tunnel on port ${PORT}...`);
  let ngrokOutput = '';
  const ngrokProc = spawn('ngrok', ['http', String(PORT), '--log=stdout', '--log-level=warn'], {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  ngrokProc.stdout.on('data', (chunk) => {
    ngrokOutput += chunk.toString();
  });
  ngrokProc.stderr.on('data', (chunk) => {
    ngrokOutput += chunk.toString();
  });

  const cleanup = () => {
    if (!ngrokProc.killed) ngrokProc.kill('SIGTERM');
    if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
  };

  let serverProc = null;
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });

  ngrokProc.on('error', (err) => {
    console.error('\n  Could not start ngrok:', err.message);
    console.error('  Install ngrok (https://ngrok.com/download) and authenticate with:');
    console.error('  ngrok config add-authtoken <YOUR_TOKEN>\n');
    process.exit(1);
  });

  const publicUrl = await pollNgrokPublicUrl();
  if (!publicUrl) {
    console.error('\n  Failed to acquire an ngrok HTTPS tunnel URL.');
    if (ngrokOutput.trim()) {
      console.error('  ngrok output:\n', ngrokOutput.trim());
    }
    console.error('  Tip: run `ngrok config add-authtoken <YOUR_TOKEN>` once if ngrok is not authenticated.\n');
    cleanup();
    process.exit(1);
  }

  serverProc = spawn(process.execPath, [path.join(ROOT_DIR, 'server', 'prod.mjs')], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: String(PORT),
      PUBLIC_URL: publicUrl,
    },
  });

  serverProc.on('exit', (code) => {
    cleanup();
    process.exit(code ?? 0);
  });

  ngrokProc.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`\n  ngrok exited unexpectedly (code ${code}).`);
      cleanup();
      process.exit(code);
    }
  });
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
