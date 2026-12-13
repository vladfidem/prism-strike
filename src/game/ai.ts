import {
  BOARD_SIZE,
  OVERDRIVE_MAX,
  coordKey,
  getResonatorCells,
  inBounds,
  type ClientMatchView,
  type GridCoord,
  type TurnAction,
} from './engine.mjs';

export type BotDifficulty = 'cadet' | 'operator' | 'architect';

const BOT_DIFFICULTY_STORAGE_KEY = 'prism-strike:bot-difficulty';

export function loadBotDifficulty(): BotDifficulty {
  if (typeof window === 'undefined') return 'operator';
  try {
    const raw = window.localStorage.getItem(BOT_DIFFICULTY_STORAGE_KEY);
    if (raw === 'cadet' || raw === 'operator' || raw === 'architect') {
      return raw;
    }
  } catch {
    // Ignore storage access errors in private browsing
  }
  return 'operator';
}

export function saveBotDifficulty(level: BotDifficulty): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BOT_DIFFICULTY_STORAGE_KEY, level);
  } catch {
    // Ignore storage access errors
  }
}

interface AnalyzedBoard {
  sunkKeys: Set<string>;
  openHits: GridCoord[];
  openHitKeys: Set<string>;
  empty: Uint8Array;
  boost: Float64Array;
  remainingBySize: Map<number, number>;
}

function cellIdx(row: number, col: number): number {
  return row * BOARD_SIZE + col;
}

function isUntargeted(shots: Record<string, string>, row: number, col: number): boolean {
  return inBounds(row, col) && shots[coordKey(row, col)] === undefined;
}

function analyzeView(view: ClientMatchView): AnalyzedBoard {
  const sunkKeys = new Set<string>();
  for (const r of view.enemy.shatteredResonators) {
    for (const c of getResonatorCells(r)) {
      sunkKeys.add(coordKey(c.row, c.col));
    }
  }

  const openHits: GridCoord[] = [];
  const openHitKeys = new Set<string>();
  for (const [key, mark] of Object.entries(view.enemy.shots)) {
    if (mark !== 'hit' || sunkKeys.has(key)) continue;
    const [rStr, cStr] = key.split(',');
    const row = Number(rStr);
    const col = Number(cStr);
    if (inBounds(row, col)) {
      openHits.push({ row, col });
      openHitKeys.add(key);
    }
  }

  const empty = new Uint8Array(BOARD_SIZE * BOARD_SIZE);
  const boost = new Float64Array(BOARD_SIZE * BOARD_SIZE).fill(1);
  for (const scan of view.enemy.scans) {
    let knownHits = 0;
    const cells: number[] = [];
    for (let dr = 0; dr < 2; dr += 1) {
      for (let dc = 0; dc < 2; dc += 1) {
        const r = scan.row + dr;
        const c = scan.col + dc;
        if (!inBounds(r, c)) continue;
        const mark = view.enemy.shots[coordKey(r, c)];
        if (mark === 'hit') knownHits += 1;
        cells.push(cellIdx(r, c));
      }
    }
    const remainingInBox = scan.count - knownHits;
    if (scan.count === 0 || (scan.count < 2 && remainingInBox <= 0)) {
      for (const idx of cells) empty[idx] = 1;
    } else if (remainingInBox > 0) {
      const mult = 1 + Math.min(2, remainingInBox) * 1.65;
      for (const idx of cells) boost[idx] = (boost[idx] ?? 1) * mult;
    }
  }

  const remainingBySize = new Map<number, number>();
  for (const entry of view.enemy.fleetStatus) {
    if (entry.remaining > 0) {
      remainingBySize.set(entry.size, (remainingBySize.get(entry.size) ?? 0) + entry.remaining);
    }
  }

  return { sunkKeys, openHits, openHitKeys, empty, boost, remainingBySize };
}

function isCandidate(shots: Record<string, string>, analysis: AnalyzedBoard, idx: number): boolean {
  const row = Math.floor(idx / BOARD_SIZE);
  const col = idx % BOARD_SIZE;
  return isUntargeted(shots, row, col) && analysis.empty[idx] === 0;
}

/**
 * Unified probability density heatmap for both hunting and target finishing.
 * Enforces the no-touch rule around open hits and respects zero-count scans and remaining fleet sizes.
 */
export function computeHeatMap(view: ClientMatchView, analysis = analyzeView(view)): {
  heat: Float64Array;
  targetMode: boolean;
} {
  const heat = new Float64Array(BOARD_SIZE * BOARD_SIZE);
  const shots = view.enemy.shots;
  const targetMode = analysis.openHits.length > 0;

  for (const [size, count] of analysis.remainingBySize.entries()) {
    const orientations: Array<'h' | 'v'> = size === 1 ? ['h'] : ['h', 'v'];
    for (const orientation of orientations) {
      const maxRow = orientation === 'v' ? BOARD_SIZE - size : BOARD_SIZE - 1;
      const maxCol = orientation === 'h' ? BOARD_SIZE - size : BOARD_SIZE - 1;
      for (let row = 0; row <= maxRow; row += 1) {
        for (let col = 0; col <= maxCol; col += 1) {
          const cells = getResonatorCells({ row, col, size, orientation });
          let valid = true;
          let covers = 0;

          for (const c of cells) {
            const key = coordKey(c.row, c.col);
            const idx = cellIdx(c.row, c.col);
            const mark = shots[key];
            if (mark === 'miss' || mark === 'cleared' || analysis.empty[idx] === 1 || analysis.sunkKeys.has(key)) {
              valid = false;
              break;
            }
            if (mark === 'hit') {
              if (!analysis.openHitKeys.has(key)) {
                valid = false;
                break;
              }
              covers += 1;
            }
          }
          if (!valid) continue;

          // Cannot touch an open hit from outside (violates no-contact rule between distinct resonators)
          if (targetMode) {
            for (const h of analysis.openHits) {
              let inside = false;
              let near = false;
              for (const c of cells) {
                if (c.row === h.row && c.col === h.col) {
                  inside = true;
                } else if (Math.abs(c.row - h.row) <= 1 && Math.abs(c.col - h.col) <= 1) {
                  near = true;
                }
              }
              if (near && !inside) {
                valid = false;
                break;
              }
            }
            if (!valid || covers === 0) continue;
          }

          const weight = count * (targetMode ? 1 + covers * 4 : 1);
          for (const c of cells) {
            const idx = cellIdx(c.row, c.col);
            if (isCandidate(shots, analysis, idx)) {
              heat[idx] = (heat[idx] ?? 0) + weight * (analysis.boost[idx] ?? 1);
            }
          }
        }
      }
    }
  }

  return { heat, targetMode };
}

function pickMax(values: Float64Array, ok: (idx: number) => boolean, rng: () => number): number {
  let best = -1;
  let bestVal = -Infinity;
  let ties = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (!ok(i)) continue;
    const v = values[i] ?? 0;
    if (v > bestVal) {
      bestVal = v;
      best = i;
      ties = 1;
    } else if (v === bestVal) {
      ties += 1;
      if (rng() < 1 / ties) best = i;
    }
  }
  return best;
}

function pickWeighted(values: Float64Array, ok: (idx: number) => boolean, rng: () => number, power = 1): number {
  let total = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i] ?? 0;
    if (ok(i) && v > 0) total += Math.pow(v, power);
  }
  if (total <= 0) return -1;
  let r = rng() * total;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i] ?? 0;
    if (!ok(i) || v <= 0) continue;
    r -= Math.pow(v, power);
    if (r <= 0) return i;
  }
  return -1;
}

function pickRandom(ok: (idx: number) => boolean, rng: () => number): number {
  const pool: number[] = [];
  for (let i = 0; i < BOARD_SIZE * BOARD_SIZE; i += 1) {
    if (ok(i)) pool.push(i);
  }
  if (pool.length === 0) return -1;
  return pool[Math.floor(rng() * pool.length)] ?? -1;
}

function pickBestScanAnchor(
  view: ClientMatchView,
  analysis: AnalyzedBoard,
  heat: Float64Array,
): GridCoord | null {
  const scanned = new Set(view.enemy.scans.map((s) => coordKey(s.row, s.col)));
  let best: GridCoord | null = null;
  let bestHeat = 0;

  for (let row = 0; row <= BOARD_SIZE - 2; row += 1) {
    for (let col = 0; col <= BOARD_SIZE - 2; col += 1) {
      if (scanned.has(coordKey(row, col))) continue;
      let sum = 0;
      let open = 0;
      for (let dr = 0; dr < 2; dr += 1) {
        for (let dc = 0; dc < 2; dc += 1) {
          const idx = cellIdx(row + dr, col + dc);
          if (isCandidate(view.enemy.shots, analysis, idx)) {
            sum += heat[idx] ?? 0;
            open += 1;
          }
        }
      }
      if (open >= 3 && sum > bestHeat) {
        bestHeat = sum;
        best = { row, col };
      }
    }
  }
  return best;
}

export function chooseBotAction(
  view: ClientMatchView,
  rng: () => number = Math.random,
  difficulty: BotDifficulty = 'architect',
): TurnAction {
  const analysis = analyzeView(view);
  const { heat, targetMode } = computeHeatMap(view, analysis);
  const shots = view.enemy.shots;

  const okCandidate = (idx: number) => isCandidate(shots, analysis, idx);
  const okAny = (idx: number) => isUntargeted(shots, Math.floor(idx / BOARD_SIZE), idx % BOARD_SIZE);

  let chosenIdx = -1;
  if (difficulty === 'cadet') {
    if (targetMode && rng() < 0.32) {
      chosenIdx = pickWeighted(heat, okCandidate, rng, 1);
    }
    if (chosenIdx < 0) chosenIdx = pickRandom(okAny, rng);
  } else if (difficulty === 'operator') {
    if (targetMode) {
      chosenIdx = rng() < 0.72 ? pickMax(heat, okCandidate, rng) : pickRandom(okAny, rng);
    } else {
      chosenIdx = rng() < 0.45 ? pickWeighted(heat, okCandidate, rng, 1) : pickRandom(okAny, rng);
    }
  } else {
    chosenIdx = pickMax(heat, okCandidate, rng);
  }

  if (chosenIdx < 0) chosenIdx = pickRandom(okAny, rng);
  const row = Math.max(0, Math.floor(chosenIdx / BOARD_SIZE));
  const col = Math.max(0, chosenIdx % BOARD_SIZE);

  const overdriveReady = view.config.overdriveEnabled && view.self.overdrive >= OVERDRIVE_MAX;
  if (overdriveReady) {
    if (difficulty === 'cadet') {
      if (rng() < 0.5) return { kind: 'ricochet', row, col };
    } else if (targetMode) {
      return { kind: 'ricochet', row, col };
    } else if (difficulty === 'architect' || rng() < 0.6) {
      const scanAnchor = pickBestScanAnchor(view, analysis, heat);
      if (scanAnchor) {
        return { kind: 'scan', row: scanAnchor.row, col: scanAnchor.col };
      }
      return { kind: 'ricochet', row, col };
    }
  }

  return { kind: 'fire', row, col };
}
