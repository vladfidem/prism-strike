# AGENTS.md — PRISM STRIKE

Project guidelines for contributors and AI coding agents working on **PRISM STRIKE**.

## Stack & Commands

- **Runtime / Package Manager:** Node.js + `pnpm` (ESM, `"type": "module"`)
- **Frontend:** TypeScript, Vite, Three.js, procedural Web Audio API (no external media assets)
- **Multiplayer Server:** Node.js HTTP + `ws` WebSocket hub (`server/room-hub.mjs`, `server/prod.mjs`)
- **Tests:** Vitest (`tests/*.test.ts`)

```bash
pnpm dev        # Vite dev server + LAN/WS hub on 0.0.0.0:5173
pnpm typecheck  # Strict TypeScript check (tsc --noEmit)
pnpm test       # Run Vitest unit & integration suite
pnpm build      # Typecheck + production Vite build to dist/
pnpm start      # Serve dist/ + WS hub on 0.0.0.0:3000
pnpm share      # Serve production build and open public ngrok HTTPS tunnel
```

## Architecture Principles

- Keep modules focused and cohesive; separate 3D rendering (`src/scene/`), game rules (`src/game/`), orchestration (`src/app/`), HUD templates/events (`src/ui/`), networking (`src/net/`, `server/`), and localization (`src/i18n.ts`).
- Keep `src/game/engine.mjs` pure and runtime-agnostic so both browser and Node server share the exact same authoritative rules.
- Keep user-facing strings in `src/i18n.ts` (`uk` and `en`) — never hardcode visible copy or combat popups in scene/app logic.
- Dispose GPU resources (`BufferGeometry`, `Material`, `Texture`, `RenderTarget`) cleanly and avoid per-frame object allocations inside `requestAnimationFrame` loops.
- Preserve mobile Safari compatibility (`ResizeObserver`, `visualViewport`, `webglcontextlost`, `pointercancel`, `safe-area-inset`).

## Git, Commits & Versioning

- **Branching:** Always develop features and upgrades on a dedicated branch (`feat/...`, `fix/...`, `refactor/...`), never directly on `main` unless explicitly requested.
- **Merging, Cleanup & Tagging:** After merging a feature/fix branch into `main`, delete the merged branch (`git branch -d <branch>`) and create a Git tag matching the `package.json` version (e.g., `v1.11.2`).
- **Conventional Commits:** Every commit must follow `type(scope): concise description` (e.g., `feat(graphics): ...`, `fix(net): ...`, `refactor(app): ...`, `docs: ...`, `test: ...`).
- **Incremental Commits:** Commit after each coherent, verified milestone rather than bundling unrelated changes into one giant commit.
- **Semantic Versioning (`package.json`):**
  - Bump **MINOR** (`x.Y.0`) when landing a notable user-facing feature milestone.
  - Bump **PATCH** (`x.y.Z`) for bug fixes, stability improvements, or small polish releases.
  - Bump **MAJOR** (`X.0.0`) only for breaking protocol/architecture shifts.
- **Verification Before Commit:** Run `pnpm typecheck` and `pnpm test` (and `pnpm build` for client/server changes) before committing each stage. Never claim a skipped check passed.
