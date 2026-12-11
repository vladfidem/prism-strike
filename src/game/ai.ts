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

function isUntargeted(shots: Record<string, string>, row: number, col: number): boolean {
  return inBounds(row, col) && shots[coordKey(row, col)] === undefined;
}

function getUnresolvedHits(view: ClientMatchView): GridCoord[] {
  const shatteredKeys = new Set<string>();
  for (const r of view.enemy.shatteredResonators) {
    for (const c of getResonatorCells(r)) {
      shatteredKeys.add(coordKey(c.row, c.col));
    }
  }
  const unresolved: GridCoord[] = [];
  for (const [key, mark] of Object.entries(view.enemy.shots)) {
    if (mark !== 'hit' || shatteredKeys.has(key)) continue;
    const [rStr, cStr] = key.split(',');
    unresolved.push({ row: Number(rStr), col: Number(cStr) });
  }
  return unresolved;
}

function getTargetCandidates(hits: GridCoord[], shots: Record<string, string>): GridCoord[] {
  if (hits.length === 0) return [];

  if (hits.length >= 2) {
    const sameRow = hits.every((h) => h.row === hits[0]!.row);
    const sameCol = hits.every((h) => h.col === hits[0]!.col);
    if (sameRow) {
      const row = hits[0]!.row;
      const cols = hits.map((h) => h.col).sort((a, b) => a - b);
      const ends = [
        { row, col: cols[0]! - 1 },
        { row, col: cols[cols.length - 1]! + 1 },
      ].filter((c) => isUntargeted(shots, c.row, c.col));
      if (ends.length > 0) return ends;
    }
    if (sameCol) {
      const col = hits[0]!.col;
      const rows = hits.map((h) => h.row).sort((a, b) => a - b);
      const ends = [
        { row: rows[0]! - 1, col },
        { row: rows[rows.length - 1]! + 1, col },
      ].filter((c) => isUntargeted(shots, c.row, c.col));
      if (ends.length > 0) return ends;
    }
  }

  const seen = new Set<string>();
  const neighbors: GridCoord[] = [];
  for (const hit of hits) {
    for (const [dr, dc] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      const nr = hit.row + dr;
      const nc = hit.col + dc;
      const key = coordKey(nr, nc);
      if (!seen.has(key) && isUntargeted(shots, nr, nc)) {
        seen.add(key);
        neighbors.push({ row: nr, col: nc });
      }
    }
  }
  return neighbors;
}

function pickBestScanAnchor(view: ClientMatchView, rng: () => number): GridCoord | null {
  const scanned = new Set(view.enemy.scans.map((s) => coordKey(s.row, s.col)));
  let bestScore = -1;
  let best: GridCoord[] = [];

  for (let row = 0; row <= BOARD_SIZE - 2; row += 1) {
    for (let col = 0; col <= BOARD_SIZE - 2; col += 1) {
      if (scanned.has(coordKey(row, col))) continue;
      let unknown = 0;
      for (let dr = 0; dr < 2; dr += 1) {
        for (let dc = 0; dc < 2; dc += 1) {
          if (isUntargeted(view.enemy.shots, row + dr, col + dc)) unknown += 1;
        }
      }
      if (unknown < 3) continue;
      if (unknown > bestScore) {
        bestScore = unknown;
        best = [{ row, col }];
      } else if (unknown === bestScore) {
        best.push({ row, col });
      }
    }
  }

  if (best.length === 0) return null;
  return best[Math.floor(rng() * best.length)] ?? null;
}

function computeDensityHeatmap(view: ClientMatchView): number[][] {
  const heat = Array.from({ length: BOARD_SIZE }, () => Array<number>(BOARD_SIZE).fill(0));
  const shots = view.enemy.shots;

  const remainingSizes: number[] = [];
  for (const entry of view.enemy.fleetStatus) {
    for (let i = 0; i < entry.remaining; i += 1) {
      remainingSizes.push(entry.size);
    }
  }

  for (const size of remainingSizes) {
    const orientations: Array<'h' | 'v'> = size === 1 ? ['h'] : ['h', 'v'];
    for (const orientation of orientations) {
      const maxRow = orientation === 'v' ? BOARD_SIZE - size : BOARD_SIZE - 1;
      const maxCol = orientation === 'h' ? BOARD_SIZE - size : BOARD_SIZE - 1;
      for (let row = 0; row <= maxRow; row += 1) {
        for (let col = 0; col <= maxCol; col += 1) {
          const cells = getResonatorCells({ row, col, size, orientation });
          if (cells.every((c) => isUntargeted(shots, c.row, c.col))) {
            for (const c of cells) {
              heat[c.row]![c.col] = (heat[c.row]![c.col] ?? 0) + 1;
            }
          }
        }
      }
    }
  }

  // Factor in existing ECHO SCAN readouts
  for (const scan of view.enemy.scans) {
    let knownHits = 0;
    const unknowns: GridCoord[] = [];
    for (let dr = 0; dr < 2; dr += 1) {
      for (let dc = 0; dc < 2; dc += 1) {
        const mark = shots[coordKey(scan.row + dr, scan.col + dc)];
        if (mark === 'hit') knownHits += 1;
        else if (mark === undefined) unknowns.push({ row: scan.row + dr, col: scan.col + dc });
      }
    }
    const remainingInBox = scan.count - knownHits;
    for (const cell of unknowns) {
      if (remainingInBox <= 0) {
        heat[cell.row]![cell.col] = 0;
      } else {
        heat[cell.row]![cell.col] = (heat[cell.row]![cell.col] ?? 1) + remainingInBox * 18;
      }
    }
  }

  return heat;
}

export function chooseBotAction(view: ClientMatchView, rng: () => number = Math.random): TurnAction {
  const overdriveReady = view.config.overdriveEnabled && view.self.overdrive >= OVERDRIVE_MAX;
  const unresolved = getUnresolvedHits(view);
  const targets = getTargetCandidates(unresolved, view.enemy.shots);

  if (targets.length > 0) {
    const pick = targets[Math.floor(rng() * targets.length)]!;
    return {
      kind: overdriveReady ? 'ricochet' : 'fire',
      row: pick.row,
      col: pick.col,
    };
  }

  if (overdriveReady && rng() < 0.65) {
    const scanAnchor = pickBestScanAnchor(view, rng);
    if (scanAnchor) {
      return { kind: 'scan', row: scanAnchor.row, col: scanAnchor.col };
    }
  }

  const heat = computeDensityHeatmap(view);
  let bestScore = -1;
  let bestCells: GridCoord[] = [];

  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (!isUntargeted(view.enemy.shots, row, col)) continue;
      const score = heat[row]![col] ?? 0;
      if (score > bestScore) {
        bestScore = score;
        bestCells = [{ row, col }];
      } else if (score === bestScore) {
        bestCells.push({ row, col });
      }
    }
  }

  const choice = bestCells[Math.floor(rng() * bestCells.length)] ?? { row: 0, col: 0 };
  return {
    kind: overdriveReady ? 'ricochet' : 'fire',
    row: choice.row,
    col: choice.col,
  };
}
