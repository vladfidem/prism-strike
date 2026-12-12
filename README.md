# PRISM STRIKE

A kinetic neon **2.5D Three.js** tactical duel inspired by Battleship, featuring crystalline energy resonators, procedural Web Audio API sound synthesis (zero external media assets), and local/online multiplayer (Solo vs Bot, Local Hotseat, LAN Wi-Fi, and instant public sharing via `ngrok`).

## Features

- **Energy Resonators (10×10 grid, no orthogonal or diagonal contact):**
  - `TITAN CORE` (4 cells × 1) — pulsing plasma core reactor with three counter-rotating neon rings.
  - `PRISM NODE` (3 cells × 2) — optical relay with an internal laser beam and spinning octahedron crystal.
  - `PULSE CELL` (2 cells × 3) — twin capacitors bridged by live 3D electric ribbons.
  - `SPARK BEACON` (1 cell × 4) — floating crystal beacon above a hexagonal emitter pad.
- **High-Fidelity 2.5D Graphics & Performance:**
  - WebGL2 **MSAA 4×** + HDR `HalfFloat` `UnrealBloomPass` (with FXAA fallback and selectable **Auto / High / Medium** graphics presets inside Settings).
  - Procedural neon studio IBL (`PMREM`), brushed metallic micro-textures, `MeshPhysicalMaterial` clearcoat crystals, anti-aliased GLSL horizon grid (`fwidth()`), soft bokeh particles, 3D volumetric beam trails, and instanced crystal shatter shards.
  - **200 beveled tiles rendered in 2 `InstancedMesh` draw calls** with spring physics, shockwaves, 45 ms hit-stop, screen shake, chromatic aberration, and localized halftone comic popups.
- **Camera Focus, Zoom & Mobile UX:**
  - Gentle turn-driven camera auto-focus (~20–25% shift toward the active board while keeping both boards framed).
  - Smooth `1.0×–1.55×` zoom via mouse wheel, 2-finger pinch-to-zoom, keyboard (`+` / `-` / `0`), or compact HUD buttons.
  - Portrait-first mobile layout placing the interactive enemy target board at the bottom (closer and easier to tap) and own defense matrix above, tappable fleet status popovers, double-tap-zoom prevention, `ResizeObserver` / `visualViewport` sync, and `webglcontextlost` recovery.
- **Procedural Web Audio API (no MP3/WAV files):**
  - Coordinate-pitched hover ticks, laser sweeps, sub-bass punches + escalating pentatonic chimes on hit streaks, crystal shatter bursts, sonar misses, and tension-reactive synthwave bass.
- **Game Modes:**
  - **Solo vs Bot** — density-heatmap tactical AI with axis tracking and OVERDRIVE usage.
  - **Local Hotseat** — two players on one device with placement privacy curtains, 1-second turn shields, or **Quick Battle** mode (cloaks intact own resonators for zero-pause turns).
  - **Online / LAN Arena** — authoritative WebSocket hub (`/ws`) with 4-letter room codes, QR invite links, live opponent ghost reticle, heartbeat (`ping`/`pong`), and 25-second `sessionToken` grace-period reconnection.
- **OVERDRIVE (optional in Lobby):** 3 hits charge **ECHO SCAN 2×2** or **RICOCHET BEAM**.
- **Full Localization:** Ukrainian (`UA`) default + English (`EN`) switcher covering all HUD copy, settings, and in-game combat popups.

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

Play online with friends outside your local network via an `ngrok` HTTPS tunnel (requires authenticated `ngrok` CLI):

```bash
pnpm share
```

`pnpm share` builds `dist/` if needed, starts the production server and an `ngrok` tunnel, and automatically populates QR codes and the **Copy invite link** button with the public HTTPS URL.

## Verification

```bash
pnpm typecheck
pnpm test
pnpm build
```
