# PRISM STRIKE

A kinetic neon **2.5D Three.js** tactical duel inspired by Battleship, featuring crystalline energy resonators, studio-grade procedural Web Audio API synthesis (zero external media assets), 3-tier tactical AI, and authoritative local/online multiplayer (Solo vs Bot, Local Hotseat, LAN Wi-Fi, `ngrok`, and **Cloudflare Workers + Durable Objects**).

## Features

- **Energy Resonators (10×10 grid, no orthogonal or diagonal contact):**
  - `TITAN CORE` (4 cells × 1) — translucent glass plasma reactor with pulsing HDR core rod and 3 counter-rotating rings.
  - `PRISM NODE` (3 cells × 2) — translucent triangular glass prism with glowing edges, live internal laser, and traveling light pulses.
  - `PULSE CELL` (2 cells × 3) — twin Tesla capacitor towers bridged by live HDR electric arcs.
  - `SPARK BEACON` (1 cell × 4) — floating translucent octahedral crystal with glowing inner core above a hex emitter pad.
- **High-FPS HDR Neon Rendering & VFX:**
  - Dedicated hardware-MSAA `HalfFloat` HDR scene target + DPR-independent 5-level **dual-filter Karis bloom** + single full-resolution composite pass (inline NaN/Inf sanitize, ACES Filmic tone mapping, sRGB, optical vignette, impact chromatic aberration & screen flash).
  - **Adaptive Quality Presets (`Auto` / `High` / `Medium`):** **Auto** uses a hysteresis DPR resolution governor (up to native **3× Retina** on mobile with ~4.5 Mp tablet/large-screen budget and anti-sawtooth ceiling lock); **High** locks native resolution (up to 3× mobile / 2× desktop); **Medium** lowers particle density and DPR cap for battery/low-end smoothness. Append `?perf=1` to any URL to display the live performance overlay (FPS/Hz, avg/p95 ms, `>34ms` frame count, DPR/buffer size, draw calls, triangles, and governor state).
  - Dual-`InstancedMesh` 10×10 matrices with **analytical SDF rounded-box neon rims** and **pixel-clamped cylindrical perimeter tubes** (guaranteed minimum pixel thickness with energy conservation — zero shimmer or dashed lines at any zoom/pitch), smoothed deadzone gyroscope parallax, trampoline wave physics, async `compileAsync` shader pre-warming, pre-allocated flash light pool, custom GLSL plasma impact columns, pooled parabolic beams, cached scan badges, pre-built shattered wireframe holograms, budgeted crystal shard bursts, and GPU CSS halftone comic popups.
- **Tactile Placement, Camera Focus, Zoom & Mobile UX:**
  - Hybrid **3D physical placement tray** + clickable blueprint chips supporting both drag-and-drop and tap-to-place.
  - **2-tap touch targeting** on touchscreens (1st tap locks the vertical laser reticle, 2nd tap fires) to prevent accidental misclicks.
  - Turn-driven camera auto-focus, smooth `1.0×–1.55×` zoom (mouse wheel, 2-finger pinch, `+`/`-`/`0`, HUD controls), portrait-first layout with the enemy target board at the bottom under your thumb, iOS 13+ gyroscope permission request, exit confirmation modal, `ResizeObserver`/`visualViewport` sync, and `webglcontextlost` recovery.
- **Studio-Grade Procedural Web Audio API (no MP3/WAV files):**
  - Procedural 2.4s stereo convolution reverb, filtered feedback delay sonar echo bus, `tanh` waveshaper distortion for shatters, inharmonic crystal bells with harmonized 5ths on hit streaks, full UI/Overdrive SFX, and a sample-accurate lookahead synthwave sequencer (bass, drums, and endgame arpeggio accelerating from 92 to 144 BPM).
- **Game Modes & AI:**
  - **Solo vs Bot** — 3 difficulty levels (**Cadet**, **Operator**, **Architect**) using a unified no-contact density heatmap solver, OVERDRIVE logic, and a live hunting ghost reticle on your board.
  - **Local Hotseat** — two players on one device with animated 6-bar neon shutter privacy curtains or **Quick Battle** mode.
  - **Online / LAN Arena** — authoritative rules (`src/game/engine.mjs`), 4-letter room codes, QR invite links, live opponent ghost reticle, heartbeat `ping`/`pong`, and 25-second `sessionToken` reconnection grace window.
- **OVERDRIVE (optional in Lobby):** 3 hits charge **ECHO SCAN 2×2** (`[1]`) with persistent 3D scan badges or **RICOCHET BEAM** (`[2]`).
- **Full Localization:** Ukrainian (`UA`) default + English (`EN`) switcher covering all HUD copy, settings, 3D captions, and combat popups.

## Getting Started

```bash
pnpm install
pnpm dev
```

Build and serve the production bundle locally over Wi-Fi:

```bash
pnpm build
pnpm start
```

Play online via an `ngrok` HTTPS tunnel (requires authenticated `ngrok` CLI):

```bash
pnpm share
```

### Deploy Permanently Online — Cloudflare Workers

`worker/index.mjs` + `wrangler.jsonc` serve `dist/` and run each online room inside a dedicated **Cloudflare Durable Object** (`PrismRoom`, SQLite-backed, WebSocket Hibernation API) sharing the exact same authoritative `src/game/engine.mjs` and 25-second reconnection window (via Durable Object Alarms):

```bash
npx wrangler login   # once
pnpm cf:dev          # test Worker locally
pnpm cf:deploy       # build & deploy to *.workers.dev
```

## Verification

```bash
pnpm typecheck
pnpm test
pnpm build
```
