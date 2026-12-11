import { describe, expect, it } from 'vitest';
import {
  BOARD_SIZE,
  OVERDRIVE_MAX,
  RESONATOR_CATALOG,
  canPlaceResonator,
  createMatchState,
  generateRandomFleet,
  performAction,
  setPlayerFleet,
  toClientView,
  validateFleet,
  type PlacedResonator,
} from '../src/game/engine.mjs';

function makeDeterministicFleet(): PlacedResonator[] {
  return [
    { id: 'titan-1', type: 'titan', size: 4, row: 0, col: 0, orientation: 'h' },
    { id: 'prism-1', type: 'prism', size: 3, row: 2, col: 0, orientation: 'h' },
    { id: 'prism-2', type: 'prism', size: 3, row: 2, col: 5, orientation: 'v' },
    { id: 'pulse-1', type: 'pulse', size: 2, row: 4, col: 0, orientation: 'h' },
    { id: 'pulse-2', type: 'pulse', size: 2, row: 6, col: 0, orientation: 'h' },
    { id: 'pulse-3', type: 'pulse', size: 2, row: 8, col: 0, orientation: 'h' },
    { id: 'spark-1', type: 'spark', size: 1, row: 0, col: 9, orientation: 'h' },
    { id: 'spark-2', type: 'spark', size: 1, row: 2, col: 9, orientation: 'h' },
    { id: 'spark-3', type: 'spark', size: 1, row: 4, col: 9, orientation: 'h' },
    { id: 'spark-4', type: 'spark', size: 1, row: 6, col: 9, orientation: 'h' },
  ];
}

describe('resonator placement rules', () => {
  it('defines the classic 10-module, 20-segment resonator fleet', () => {
    expect(BOARD_SIZE).toBe(10);
    const totalCount = RESONATOR_CATALOG.reduce((sum, spec) => sum + spec.count, 0);
    const totalSegments = RESONATOR_CATALOG.reduce((sum, spec) => sum + spec.count * spec.size, 0);
    expect(totalCount).toBe(10);
    expect(totalSegments).toBe(20);
  });

  it('rejects out-of-bounds, overlapping, and diagonally touching resonators', () => {
    const existing: PlacedResonator[] = [
      { id: 'titan-1', type: 'titan', size: 4, row: 3, col: 3, orientation: 'h' },
    ];
    // Out of bounds
    expect(canPlaceResonator(existing, { id: 'p', type: 'prism', size: 3, row: 0, col: 8, orientation: 'h' })).toBe(false);
    // Overlapping
    expect(canPlaceResonator(existing, { id: 'p', type: 'pulse', size: 2, row: 2, col: 4, orientation: 'v' })).toBe(false);
    // Orthogonally adjacent
    expect(canPlaceResonator(existing, { id: 's', type: 'spark', size: 1, row: 4, col: 5, orientation: 'h' })).toBe(false);
    // Diagonally adjacent
    expect(canPlaceResonator(existing, { id: 's', type: 'spark', size: 1, row: 2, col: 2, orientation: 'h' })).toBe(false);
    // Clear gap of 1 cell
    expect(canPlaceResonator(existing, { id: 's', type: 'spark', size: 1, row: 1, col: 2, orientation: 'h' })).toBe(true);
    // Moving an existing resonator ignores itself
    expect(
      canPlaceResonator(existing, { id: 'titan-1', type: 'titan', size: 4, row: 3, col: 4, orientation: 'h' }, 'titan-1'),
    ).toBe(true);
  });

  it('generates valid randomized fleets repeatedly', () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 20; i += 1) {
      const fleet = generateRandomFleet(rng);
      expect(validateFleet(fleet)).toBe(true);
    }
  });
});

describe('battle turn flow, shatter halo, and client sanitization', () => {
  it('keeps the turn on hit, escalates combo, clears shattered perimeter, and hides intact enemy units', () => {
    const state = createMatchState({ mode: 'hotseat', overdriveEnabled: true, quickBattle: false });
    expect(setPlayerFleet(state, 0, makeDeterministicFleet()).ok).toBe(true);
    expect(state.phase).toBe('placement');
    expect(setPlayerFleet(state, 1, makeDeterministicFleet()).ok).toBe(true);
    expect(state.phase).toBe('battle');
    expect(state.activePlayer).toBe(0);

    // Hit single-cell spark-1 at (0,9) -> shattered immediately
    const shatter = performAction(state, 0, { kind: 'fire', row: 0, col: 9 });
    expect(shatter.ok).toBe(true);
    if (!shatter.ok || shatter.kind !== 'fire') return;
    expect(shatter.impacts[0]?.outcome).toBe('shattered');
    expect(shatter.impacts[0]?.resonator?.id).toBe('spark-1');
    expect(shatter.impacts[0]?.clearedCells).toEqual(
      expect.arrayContaining([
        { row: 0, col: 8 },
        { row: 1, col: 8 },
        { row: 1, col: 9 },
      ]),
    );
    expect(state.activePlayer).toBe(0);
    expect(state.players[0].combo).toBe(1);
    expect(state.players[0].overdrive).toBe(1);

    // Cannot shoot auto-cleared perimeter cell
    const clearedShot = performAction(state, 0, { kind: 'fire', row: 0, col: 8 });
    expect(clearedShot.ok).toBe(false);

    // Second hit raises combo to 2
    const secondHit = performAction(state, 0, { kind: 'fire', row: 0, col: 0 });
    expect(secondHit.ok).toBe(true);
    expect(state.players[0].combo).toBe(2);

    // Sanitized client view reveals only shattered enemy resonators
    const view = toClientView(state, 0);
    expect(view.enemy.shatteredResonators.map((r) => r.id)).toEqual(['spark-1']);
    expect(view.self.resonators).toHaveLength(10);

    // Privacy option hides intact own resonators
    const cloakedView = toClientView(state, 0, { hideOwnResonators: true });
    expect(cloakedView.self.resonators).toHaveLength(0);

    // Miss resets combo and passes turn to player 1
    const miss = performAction(state, 0, { kind: 'fire', row: 9, col: 9 });
    expect(miss.ok).toBe(true);
    expect(state.players[0].combo).toBe(0);
    expect(state.activePlayer).toBe(1);
  });
});

describe('OVERDRIVE abilities', () => {
  function setupChargedMatch() {
    const state = createMatchState({ mode: 'ai', overdriveEnabled: true, quickBattle: false });
    setPlayerFleet(state, 0, makeDeterministicFleet());
    setPlayerFleet(state, 1, makeDeterministicFleet());
    // Land 3 hits on titan-1 (0,0), (0,1), (0,2)
    performAction(state, 0, { kind: 'fire', row: 0, col: 0 });
    performAction(state, 0, { kind: 'fire', row: 0, col: 1 });
    performAction(state, 0, { kind: 'fire', row: 0, col: 2 });
    expect(state.players[0].overdrive).toBe(OVERDRIVE_MAX);
    return state;
  }

  it('runs ECHO SCAN on a clamped 2x2 area, counts enemy segments, consumes charge, and ends turn', () => {
    const state = setupChargedMatch();
    // Anchor at (1, 0) inspects (1,0),(1,1),(2,0),(2,1) -> 2 segments of prism-1
    const scan = performAction(state, 0, { kind: 'scan', row: 1, col: 0 });
    expect(scan.ok).toBe(true);
    if (!scan.ok || scan.kind !== 'scan') return;
    expect(scan.scan).toEqual({ row: 1, col: 0, count: 2, label: '2+' });
    expect(state.players[0].overdrive).toBe(0);
    expect(state.activePlayer).toBe(1);
  });

  it('triggers RICOCHET BEAM onto an untargeted adjacent tile on hit and keeps turn without refilling gauge', () => {
    const state = setupChargedMatch();
    // Fire ricochet at (4,0) which is pulse-1 [(4,0), (4,1)]
    const result = performAction(state, 0, { kind: 'ricochet', row: 4, col: 0 }, () => 0);
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== 'ricochet') return;
    expect(result.impacts).toHaveLength(2);
    expect(result.impacts[0]?.row).toBe(4);
    expect(result.impacts[0]?.col).toBe(0);
    const second = result.impacts[1]!;
    const manhattan = Math.abs(second.row - 4) + Math.abs(second.col - 0);
    expect(manhattan).toBe(1);
    expect(state.players[0].overdrive).toBe(0);
    expect(state.activePlayer).toBe(0);
  });

  it('blocks overdrive actions when disabled in match config', () => {
    const state = createMatchState({ mode: 'ai', overdriveEnabled: false, quickBattle: false });
    setPlayerFleet(state, 0, makeDeterministicFleet());
    setPlayerFleet(state, 1, makeDeterministicFleet());
    performAction(state, 0, { kind: 'fire', row: 0, col: 0 });
    performAction(state, 0, { kind: 'fire', row: 0, col: 1 });
    performAction(state, 0, { kind: 'fire', row: 0, col: 2 });
    expect(state.players[0].overdrive).toBe(0);
    expect(performAction(state, 0, { kind: 'scan', row: 0, col: 0 }).ok).toBe(false);
  });

  it('declares winner once all 20 resonator segments are shattered', () => {
    const state = createMatchState({ mode: 'ai', overdriveEnabled: false, quickBattle: false });
    const fleet = makeDeterministicFleet();
    setPlayerFleet(state, 0, fleet);
    setPlayerFleet(state, 1, fleet);
    for (const r of fleet) {
      for (let i = 0; i < r.size; i += 1) {
        const row = r.orientation === 'v' ? r.row + i : r.row;
        const col = r.orientation === 'h' ? r.col + i : r.col;
        const res = performAction(state, 0, { kind: 'fire', row, col });
        expect(res.ok).toBe(true);
      }
    }
    expect(state.phase).toBe('finished');
    expect(state.winner).toBe(0);
  });
});
