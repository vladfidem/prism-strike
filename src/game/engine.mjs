export const BOARD_SIZE = 10;
export const OVERDRIVE_MAX = 3;
export const TOTAL_SEGMENTS = 20;
export const QUICK_EMOTES = Object.freeze(['gg', 'nice', 'incoming', 'rematch']);

export const RESONATOR_CATALOG = Object.freeze([
  Object.freeze({ type: 'titan', name: 'TITAN CORE', size: 4, count: 1 }),
  Object.freeze({ type: 'prism', name: 'PRISM NODE', size: 3, count: 2 }),
  Object.freeze({ type: 'pulse', name: 'PULSE CELL', size: 2, count: 3 }),
  Object.freeze({ type: 'spark', name: 'SPARK BEACON', size: 1, count: 4 }),
]);

const CATALOG_BY_TYPE = new Map(RESONATOR_CATALOG.map((spec) => [spec.type, spec]));

export function coordKey(row, col) {
  return `${row},${col}`;
}

export function inBounds(row, col) {
  return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE;
}

export function clampScanAnchor(row, col) {
  return {
    row: Math.max(0, Math.min(BOARD_SIZE - 2, Math.floor(row))),
    col: Math.max(0, Math.min(BOARD_SIZE - 2, Math.floor(col))),
  };
}

export function getResonatorCells(resonator) {
  const cells = [];
  for (let i = 0; i < resonator.size; i += 1) {
    cells.push({
      row: resonator.orientation === 'v' ? resonator.row + i : resonator.row,
      col: resonator.orientation === 'h' ? resonator.col + i : resonator.col,
    });
  }
  return cells;
}

export function getPerimeterCells(cells) {
  const occupied = new Set(cells.map((c) => coordKey(c.row, c.col)));
  const seen = new Set();
  const result = [];
  for (const cell of cells) {
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        if (dr === 0 && dc === 0) continue;
        const nr = cell.row + dr;
        const nc = cell.col + dc;
        if (!inBounds(nr, nc)) continue;
        const key = coordKey(nr, nc);
        if (occupied.has(key) || seen.has(key)) continue;
        seen.add(key);
        result.push({ row: nr, col: nc });
      }
    }
  }
  return result;
}

export function canPlaceResonator(resonators, candidate, ignoreId) {
  if (!candidate || (candidate.orientation !== 'h' && candidate.orientation !== 'v')) {
    return false;
  }
  const spec = CATALOG_BY_TYPE.get(candidate.type);
  if (!spec || candidate.size !== spec.size) {
    return false;
  }
  const candidateCells = getResonatorCells(candidate);
  if (candidateCells.some((c) => !inBounds(c.row, c.col))) {
    return false;
  }

  const forbidden = new Set();
  for (const existing of resonators) {
    if (ignoreId !== undefined && existing.id === ignoreId) continue;
    const cells = getResonatorCells(existing);
    for (const c of cells) {
      forbidden.add(coordKey(c.row, c.col));
    }
    for (const p of getPerimeterCells(cells)) {
      forbidden.add(coordKey(p.row, p.col));
    }
  }

  return candidateCells.every((c) => !forbidden.has(coordKey(c.row, c.col)));
}

export function validateFleet(resonators) {
  if (!Array.isArray(resonators)) return false;
  const counts = new Map();
  const ids = new Set();
  const placed = [];

  for (const item of resonators) {
    if (!item || typeof item.id !== 'string' || item.id.length === 0 || ids.has(item.id)) {
      return false;
    }
    const spec = CATALOG_BY_TYPE.get(item.type);
    if (!spec || item.size !== spec.size) return false;
    if (!canPlaceResonator(placed, item)) return false;
    ids.add(item.id);
    placed.push({
      id: item.id,
      type: item.type,
      size: item.size,
      row: item.row,
      col: item.col,
      orientation: item.orientation,
    });
    counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
  }

  return RESONATOR_CATALOG.every((spec) => counts.get(spec.type) === spec.count);
}

export function cloneFleet(resonators) {
  return resonators.map((r) => ({
    id: r.id,
    type: r.type,
    size: r.size,
    row: r.row,
    col: r.col,
    orientation: r.orientation,
  }));
}

export function createBlueprintIds() {
  const list = [];
  for (const spec of RESONATOR_CATALOG) {
    for (let i = 1; i <= spec.count; i += 1) {
      list.push({ id: `${spec.type}-${i}`, type: spec.type, name: spec.name, size: spec.size });
    }
  }
  return list;
}

export function generateRandomFleet(rng = Math.random) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const placed = [];
    let ok = true;
    for (const spec of RESONATOR_CATALOG) {
      for (let i = 1; i <= spec.count; i += 1) {
        let placedOne = false;
        for (let tries = 0; tries < 120; tries += 1) {
          const orientation = rng() < 0.5 ? 'h' : 'v';
          const maxRow = orientation === 'v' ? BOARD_SIZE - spec.size : BOARD_SIZE - 1;
          const maxCol = orientation === 'h' ? BOARD_SIZE - spec.size : BOARD_SIZE - 1;
          const row = Math.floor(rng() * (maxRow + 1));
          const col = Math.floor(rng() * (maxCol + 1));
          const candidate = {
            id: `${spec.type}-${i}`,
            type: spec.type,
            size: spec.size,
            row,
            col,
            orientation,
          };
          if (canPlaceResonator(placed, candidate)) {
            placed.push(candidate);
            placedOne = true;
            break;
          }
        }
        if (!placedOne) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
    }
    if (ok && validateFleet(placed)) {
      return placed;
    }
  }
  throw new Error('Failed to generate a valid resonator fleet');
}

export function createEmptyBoard() {
  return {
    resonators: [],
    shots: {},
    scans: [],
    hitsTaken: 0,
    totalSegments: TOTAL_SEGMENTS,
  };
}

export function isResonatorShattered(board, resonator) {
  return getResonatorCells(resonator).every((c) => board.shots[coordKey(c.row, c.col)] === 'hit');
}

function findResonatorAt(board, row, col) {
  for (const resonator of board.resonators) {
    const cells = getResonatorCells(resonator);
    if (cells.some((c) => c.row === row && c.col === col)) {
      return resonator;
    }
  }
  return null;
}

export function resolveShot(board, row, col) {
  if (!inBounds(row, col)) {
    return { ok: false, reason: 'invalid' };
  }
  const key = coordKey(row, col);
  if (board.shots[key] !== undefined) {
    return { ok: false, reason: 'already-shot' };
  }
  const target = findResonatorAt(board, row, col);
  if (!target) {
    board.shots[key] = 'miss';
    return {
      ok: true,
      row,
      col,
      outcome: 'miss',
      resonator: null,
      clearedCells: [],
      defeated: false,
    };
  }

  board.shots[key] = 'hit';
  board.hitsTaken += 1;

  if (isResonatorShattered(board, target)) {
    const perimeter = getPerimeterCells(getResonatorCells(target));
    const clearedCells = [];
    for (const cell of perimeter) {
      const pKey = coordKey(cell.row, cell.col);
      if (board.shots[pKey] === undefined) {
        board.shots[pKey] = 'cleared';
        clearedCells.push(cell);
      }
    }
    return {
      ok: true,
      row,
      col,
      outcome: 'shattered',
      resonator: { ...target },
      clearedCells,
      defeated: board.hitsTaken >= board.totalSegments,
    };
  }

  return {
    ok: true,
    row,
    col,
    outcome: 'hit',
    resonator: null,
    clearedCells: [],
    defeated: board.hitsTaken >= board.totalSegments,
  };
}

export function resolveEchoScan(board, row, col) {
  if (!Number.isFinite(row) || !Number.isFinite(col)) {
    return { ok: false, reason: 'invalid' };
  }
  const anchor = clampScanAnchor(row, col);
  let count = 0;
  for (let dr = 0; dr < 2; dr += 1) {
    for (let dc = 0; dc < 2; dc += 1) {
      if (findResonatorAt(board, anchor.row + dr, anchor.col + dc)) {
        count += 1;
      }
    }
  }
  const label = count >= 2 ? '2+' : String(count);
  const entry = { row: anchor.row, col: anchor.col, count, label };
  const existingIndex = board.scans.findIndex((s) => s.row === anchor.row && s.col === anchor.col);
  if (existingIndex >= 0) {
    board.scans[existingIndex] = entry;
  } else {
    board.scans.push(entry);
  }
  return { ok: true, scan: entry };
}

function pickRicochetNeighbor(board, row, col, rng) {
  const orthogonal = [
    { row: row - 1, col },
    { row: row + 1, col },
    { row, col: col - 1 },
    { row, col: col + 1 },
  ].filter((c) => inBounds(c.row, c.col) && board.shots[coordKey(c.row, c.col)] === undefined);

  if (orthogonal.length === 0) return null;
  const idx = Math.floor(rng() * orthogonal.length);
  return orthogonal[idx] ?? null;
}

function createPlayerState() {
  return {
    board: createEmptyBoard(),
    ready: false,
    overdrive: 0,
    combo: 0,
    stats: {
      shots: 0,
      hits: 0,
      shattered: 0,
      maxCombo: 0,
    },
  };
}

export function createMatchState(config) {
  return {
    config: {
      mode: config.mode,
      overdriveEnabled: Boolean(config.overdriveEnabled),
      quickBattle: Boolean(config.quickBattle),
    },
    phase: 'placement',
    activePlayer: 0,
    winner: null,
    turnNumber: 1,
    players: [createPlayerState(), createPlayerState()],
  };
}

export function setPlayerFleet(state, playerIndex, resonators) {
  if (state.phase !== 'placement') {
    return { ok: false, reason: 'wrong-phase' };
  }
  if (playerIndex !== 0 && playerIndex !== 1) {
    return { ok: false, reason: 'invalid-player' };
  }
  if (!validateFleet(resonators)) {
    return { ok: false, reason: 'invalid-fleet' };
  }
  const player = state.players[playerIndex];
  player.board = {
    resonators: cloneFleet(resonators),
    shots: {},
    scans: [],
    hitsTaken: 0,
    totalSegments: TOTAL_SEGMENTS,
  };
  player.ready = true;
  if (state.players[0].ready && state.players[1].ready) {
    state.phase = 'battle';
    state.activePlayer = 0;
    state.turnNumber = 1;
  }
  return { ok: true, started: state.phase === 'battle' };
}

export function performAction(state, playerIndex, action, rng = Math.random) {
  if (state.phase !== 'battle') {
    return { ok: false, reason: 'wrong-phase' };
  }
  if (playerIndex !== state.activePlayer) {
    return { ok: false, reason: 'not-your-turn' };
  }
  const attacker = state.players[playerIndex];
  const defenderIndex = playerIndex === 0 ? 1 : 0;
  const defender = state.players[defenderIndex];

  if (action.kind === 'scan') {
    if (!state.config.overdriveEnabled || attacker.overdrive < OVERDRIVE_MAX) {
      return { ok: false, reason: 'overdrive-unavailable' };
    }
    const scanResult = resolveEchoScan(defender.board, action.row, action.col);
    if (!scanResult.ok) return scanResult;
    attacker.overdrive = 0;
    state.activePlayer = defenderIndex;
    state.turnNumber += 1;
    return {
      ok: true,
      kind: 'scan',
      attacker: playerIndex,
      defender: defenderIndex,
      scan: scanResult.scan,
      nextPlayer: state.activePlayer,
      winner: state.winner,
    };
  }

  if (action.kind !== 'fire' && action.kind !== 'ricochet') {
    return { ok: false, reason: 'invalid-action' };
  }

  const isRicochet = action.kind === 'ricochet';
  if (isRicochet && (!state.config.overdriveEnabled || attacker.overdrive < OVERDRIVE_MAX)) {
    return { ok: false, reason: 'overdrive-unavailable' };
  }

  const primary = resolveShot(defender.board, action.row, action.col);
  if (!primary.ok) return primary;

  if (isRicochet) {
    attacker.overdrive = 0;
  }

  const impacts = [];
  const applyImpactAccounting = (shot) => {
    attacker.stats.shots += 1;
    if (shot.outcome === 'hit' || shot.outcome === 'shattered') {
      attacker.stats.hits += 1;
      attacker.combo += 1;
      if (attacker.combo > attacker.stats.maxCombo) {
        attacker.stats.maxCombo = attacker.combo;
      }
      if (shot.outcome === 'shattered') {
        attacker.stats.shattered += 1;
      }
      if (!isRicochet && state.config.overdriveEnabled) {
        attacker.overdrive = Math.min(OVERDRIVE_MAX, attacker.overdrive + 1);
      }
      impacts.push({ ...shot, combo: attacker.combo });
      return true;
    }
    impacts.push({ ...shot, combo: 0 });
    return false;
  };

  const primaryHit = applyImpactAccounting(primary);
  let defeated = primary.defeated;

  if (isRicochet && primaryHit && !defeated) {
    const neighbor = pickRicochetNeighbor(defender.board, primary.row, primary.col, rng);
    if (neighbor) {
      const secondary = resolveShot(defender.board, neighbor.row, neighbor.col);
      if (secondary.ok) {
        applyImpactAccounting(secondary);
        defeated = defeated || secondary.defeated;
      }
    }
  }

  if (!primaryHit) {
    attacker.combo = 0;
  }

  if (defeated) {
    state.phase = 'finished';
    state.winner = playerIndex;
  } else if (!primaryHit) {
    state.activePlayer = defenderIndex;
    state.turnNumber += 1;
  }

  return {
    ok: true,
    kind: action.kind,
    attacker: playerIndex,
    defender: defenderIndex,
    impacts,
    nextPlayer: state.activePlayer,
    winner: state.winner,
    overdrive: attacker.overdrive,
    combo: attacker.combo,
  };
}

export function pickAutoShotCoord(board, rng = Math.random) {
  const candidates = [];
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (board.shots[coordKey(row, col)] === undefined) {
        candidates.push({ row, col });
      }
    }
  }
  if (candidates.length === 0) return null;
  const idx = Math.floor(rng() * candidates.length);
  return candidates[idx] ?? candidates[0];
}

export function forfeitMatch(state, losingPlayerIndex) {
  if (state.phase === 'finished') {
    return { ok: false, reason: 'already-finished' };
  }
  if (losingPlayerIndex !== 0 && losingPlayerIndex !== 1) {
    return { ok: false, reason: 'invalid-player' };
  }
  const winner = losingPlayerIndex === 0 ? 1 : 0;
  state.phase = 'finished';
  state.winner = winner;
  return { ok: true, winner, forfeitedBy: losingPlayerIndex };
}

export function summarizeFleetStatus(board) {
  return RESONATOR_CATALOG.map((spec) => {
    const matches = board.resonators.filter((r) => r.type === spec.type);
    const shattered = matches.filter((r) => isResonatorShattered(board, r)).length;
    return {
      type: spec.type,
      name: spec.name,
      size: spec.size,
      total: spec.count,
      remaining: Math.max(0, spec.count - shattered),
    };
  });
}

export function getTensionLevel(state) {
  if (state.phase !== 'battle') return 0;
  const minRemaining = Math.min(
    TOTAL_SEGMENTS - state.players[0].board.hitsTaken,
    TOTAL_SEGMENTS - state.players[1].board.hitsTaken,
  );
  return Math.max(0, Math.min(1, 1 - minRemaining / TOTAL_SEGMENTS));
}

export function toClientView(state, viewerIndex, options = {}) {
  const hideOwn = Boolean(options.hideOwnResonators);
  const revealEnemy = Boolean(options.revealEnemyOnFinish ?? true) && state.phase === 'finished';
  const enemyIndex = viewerIndex === 0 ? 1 : 0;
  const self = state.players[viewerIndex];
  const enemy = state.players[enemyIndex];

  const selfShattered = self.board.resonators.filter((r) => isResonatorShattered(self.board, r)).map((r) => ({ ...r }));
  const enemyShattered = enemy.board.resonators
    .filter((r) => isResonatorShattered(enemy.board, r))
    .map((r) => ({ ...r }));

  return {
    config: { ...state.config },
    phase: state.phase,
    viewerIndex,
    activePlayer: state.activePlayer,
    winner: state.winner,
    turnNumber: state.turnNumber,
    tension: getTensionLevel(state),
    self: {
      ready: self.ready,
      overdrive: self.overdrive,
      combo: self.combo,
      hitsTaken: self.board.hitsTaken,
      remainingSegments: TOTAL_SEGMENTS - self.board.hitsTaken,
      resonators: hideOwn ? [] : cloneFleet(self.board.resonators),
      shatteredResonators: selfShattered,
      shots: { ...self.board.shots },
      scans: self.board.scans.map((s) => ({ ...s })),
      fleetStatus: summarizeFleetStatus(self.board),
      stats: { ...self.stats },
    },
    enemy: {
      ready: enemy.ready,
      overdrive: enemy.overdrive,
      combo: enemy.combo,
      hitsTaken: enemy.board.hitsTaken,
      remainingSegments: TOTAL_SEGMENTS - enemy.board.hitsTaken,
      resonators: revealEnemy ? cloneFleet(enemy.board.resonators) : [],
      shatteredResonators: enemyShattered,
      shots: { ...enemy.board.shots },
      scans: enemy.board.scans.map((s) => ({ ...s })),
      fleetStatus: summarizeFleetStatus(enemy.board),
      stats: { ...enemy.stats },
    },
  };
}
