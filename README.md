<div align="center">

# ⚡ PRISM STRIKE

**Kinetic neon 2.5D tactical duel in the browser — built with Three.js, procedural Web Audio, and Cloudflare Durable Objects.**

[![Play Live](https://img.shields.io/badge/Play%20Live-prism--strike.workers.dev-00e5ff?style=for-the-badge&logo=cloudflare&logoColor=white)](https://prism-strike.vladfidem.workers.dev)
[![CI & Deploy](https://github.com/vladfidem/prism-strike/actions/workflows/deploy.yml/badge.svg)](https://github.com/vladfidem/prism-strike/actions/workflows/deploy.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-2.5D%20HDR-000000?logo=threedotjs&logoColor=white)
![Zero Assets](https://img.shields.io/badge/External%20Media-0%20files-ff2bd6)
![Languages](https://img.shields.io/badge/UI-UA%20%7C%20EN-12f2ff)

</div>

---

## Overview

**PRISM STRIKE** is a fast, tactile reimagining of Battleship set on twin floating neon matrices. Deploy crystalline energy resonators, charge **OVERDRIVE** abilities through hit streaks, and shatter the opposing shield before yours falls.

Every visual shader, 3D model, sound effect, and synthwave soundtrack track is **100% procedural** — zero external textures, models, or audio files.

---

## Game Modes

| Mode | Description |
| :--- | :--- |
| **Solo vs Bot** | 3 difficulty tiers (**Cadet**, **Operator**, **Architect**) powered by a no-contact density heatmap solver, OVERDRIVE usage, and a live hunting ghost reticle on your board. |
| **Local Hotseat** | Two players on one device with manual-confirm neon shutter privacy curtains — or **Quick Battle** mode with cloaked intact ships for instant turns. |
| **Online / LAN Arena** | Authoritative multiplayer rooms with 4-letter room codes, QR invite links, native Web Share, live opponent ghost reticle, and a 25-second reconnection grace window. |

---

## Energy Resonators

Placed on a **10×10 matrix** with no orthogonal or diagonal contact:

| Resonator | Size | Qty | Design |
| :--- | :---: | :---: | :--- |
| **TITAN CORE** | 4 cells | ×1 | Translucent glass plasma reactor with pulsing HDR core rod and 3 counter-rotating rings |
| **PRISM NODE** | 3 cells | ×2 | Triangular glass prism with glowing edges, live internal laser, and traveling light pulses |
| **PULSE CELL** | 2 cells | ×3 | Twin Tesla capacitor towers bridged by live HDR electric arcs |
| **SPARK BEACON** | 1 cell | ×4 | Floating translucent octahedral crystal with glowing inner core above a hex emitter pad |

---

## OVERDRIVE & Controls

Landing **3 hits** charges **OVERDRIVE** (optional toggle in Lobby):
- **`[1]` ECHO SCAN 2×2** — scans a 2×2 sector and leaves a persistent 3D count badge (`0`, `1`, `2+`).
- **`[2]` RICOCHET BEAM** — on hit, automatically arcs onto a random adjacent untouched tile.

| Action | Desktop | Touch / Mobile |
| :--- | :--- | :--- |
| Place / Move module | Drag from 3D tray or click | Drag or tap blueprint + tap cell |
| Rotate module | `R`, `Space`, Right-click, or click module | Tap Rotate or tap placed module |
| Fire / Aim | Click enemy tile | 1st tap locks reticle, 2nd tap fires |
| Camera 3D / Top-down | `V` or HUD toggle | HUD toggle |
| Zoom & Pan | Mouse wheel, `+`/`-`/`0`, Arrow keys | 2-finger pinch & drag |
| Mute audio | `M` or Settings | Settings |

---

## Technical Highlights

- **HDR 2.5D Rendering Pipeline:** Hardware-MSAA `HalfFloat` render target, DPR-independent 5-level dual-filter Karis bloom, ACES Filmic tone mapping, analytical SDF neon tile rims, pixel-clamped cylindrical perimeter tubes, and a soft-fading cosmic horizon grid around active boards.
- **Rendering performance** — All presets cap rendering at 30 FPS after three seconds without interaction or active effects and stop rendering in hidden tabs. During play, `High` and `Medium` keep fixed quality and follow the browser's frame rate. `Auto` targets 60 FPS, starts at up to 1.5× pixel density on desktop and 2× on mobile, then adjusts the 3D resolution to fit the frame budget. It keeps HDR and bloom, requests 2× MSAA and uses gradients behind the HUD.
- **Resilient Browser Support:** Graceful localized **WebGL unavailable** fallback screen (with troubleshooting hints), `webglcontextlost` recovery, `ResizeObserver` + `visualViewport` mobile Safari sync, and iOS gyroscope parallax with deadzone filtering.
- **Procedural Web Audio Engine:** 2.4s stereo convolution reverb, sonar feedback delay, `tanh` shatter distortion, harmonized hit-streak crystal bells, and a sample-accurate lookahead synthwave sequencer (92 → 144 BPM endgame escalation).
- **Shared Authoritative Engine:** `src/game/engine.mjs` is pure and runtime-agnostic — the browser client, local Node WebSocket server, and Cloudflare Durable Objects all execute the exact same rules.

---

## Project Structure

```text
src/
├── app/            # Battle choreography & placement controller
├── audio/          # Procedural Web Audio synthesizer & sequencer
├── game/           # Pure authoritative rules (engine.mjs) & 3-tier AI
├── net/            # WebSocket client with auto-reconnect
├── scene/          # Three.js arena, boards, resonators, shaders, VFX, post-FX
├── ui/             # HUD templates, event delegation, WebGL fallback screen
└── i18n.ts         # Full Ukrainian (UA) & English (EN) localization
server/             # Local Node.js HTTP + ws LAN hub & production server
worker/             # Cloudflare Workers entry + PrismRoom Durable Object
tests/              # Vitest unit & integration test suite
```

---

## Getting Started

```bash
pnpm install
pnpm dev            # Local Vite dev server + LAN WebSocket hub (0.0.0.0:5173)
```

### Local Production & Sharing

```bash
pnpm build          # Typecheck + production Vite build to dist/
pnpm start          # Serve dist/ + LAN WebSocket hub on 0.0.0.0:3000
pnpm share          # Serve production build via public ngrok HTTPS tunnel
```

### Cloudflare Workers Deployment

`worker/index.mjs` + `wrangler.jsonc` serve static `dist/` assets and run each online room inside a SQLite-backed **Cloudflare Durable Object** (`PrismRoom`, WebSocket Hibernation API):

```bash
npx wrangler login  # One-time auth
pnpm cf:dev         # Run Worker locally
pnpm cf:deploy      # Build & deploy to *.workers.dev
```

Pushes to `main` automatically run `typecheck`, `test`, `build`, and deploy to Cloudflare Workers via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

---

## Verification

Open `/?perf=1` to see rendered FPS, estimated browser refresh rate, frame times, drawing buffer size, antialiasing and quality. In each preset, compare moving the pointer or playing a turn with leaving the game idle. The overlay starts a new timing window on each activity change. An intentional idle limit is separate from the governor's `CAP30` indicator for a detected system frame limit.

```bash
pnpm typecheck      # Strict TypeScript check
pnpm test           # Run Vitest unit & integration suite
pnpm build          # Production build check
```
