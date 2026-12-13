import { describe, expect, it } from 'vitest';
import { chooseBotAction, computeHeatMap, type BotDifficulty } from '../src/game/ai';
import {
  createMatchState,
  generateRandomFleet,
  performAction,
  setPlayerFleet,
  toClientView,
  type PlacedResonator,
} from '../src/game/engine.mjs';

const FLEET: PlacedResonator[] = [
  { id: 'titan-1', type: 'titan', size: 4, row: 4, col: 3, orientation: 'h' },
  { id: 'prism-1', type: 'prism', size: 3, row: 0, col: 0, orientation: 'h' },
  { id: 'prism-2', type: 'prism', size: 3, row: 0, col: 6, orientation: 'v' },
  { id: 'pulse-1', type: 'pulse', size: 2, row: 7, col: 0, orientation: 'h' },
  { id: 'pulse-2', type: 'pulse', size: 2, row: 7, col: 4, orientation: 'h' },
  { id: 'pulse-3', type: 'pulse', size: 2, row: 9, col: 8, orientation: 'h' },
  { id: 'spark-1', type: 'spark', size: 1, row: 2, col: 0, orientation: 'h' },
  { id: 'spark-2', type: 'spark', size: 1, row: 2, col: 2, orientation: 'h' },
  { id: 'spark-3', type: 'spark', size: 1, row: 0, col: 9, orientation: 'h' },
  { id: 'spark-4', type: 'spark', size: 1, row: 9, col: 0, orientation: 'h' },
];

describe('tactical 3-difficulty AI opponent', () => {
  it('follows the axis of consecutive unresolved hits', () => {
    const state = createMatchState({ mode: 'ai', overdriveEnabled: false, quickBattle: false });
    setPlayerFleet(state, 0, FLEET);
    setPlayerFleet(state, 1, FLEET);
    performAction(state, 0, { kind: 'fire', row: 9, col: 5 });
    performAction(state, 1, { kind: 'fire', row: 4, col: 4 });
    performAction(state, 1, { kind: 'fire', row: 4, col: 5 });

    const view = toClientView(state, 1);
    const action = chooseBotAction(view, () => 0, 'architect');
    expect(action.kind).toBe('fire');
    expect([
      [4, 3],
      [4, 6],
    ]).toContainEqual([action.row, action.col]);
  });

  it('prefers RICOCHET BEAM when overdrive is charged and an unresolved hit exists', () => {
    const state = createMatchState({ mode: 'ai', overdriveEnabled: true, quickBattle: false });
    setPlayerFleet(state, 0, FLEET);
    setPlayerFleet(state, 1, FLEET);
    performAction(state, 0, { kind: 'fire', row: 9, col: 5 });
    performAction(state, 1, { kind: 'fire', row: 4, col: 3 });
    performAction(state, 1, { kind: 'fire', row: 4, col: 4 });
    performAction(state, 1, { kind: 'fire', row: 4, col: 5 });

    const view = toClientView(state, 1);
    const action = chooseBotAction(view, () => 0, 'architect');
    expect(action.kind).toBe('ricochet');
    expect([
      [4, 2],
      [4, 6],
    ]).toContainEqual([action.row, action.col]);
  });

  it('picks the only open end when the opposite end is already a miss', () => {
    const state = createMatchState({ mode: 'ai', overdriveEnabled: false, quickBattle: false });
    setPlayerFleet(state, 0, FLEET);
    setPlayerFleet(state, 1, FLEET);
    performAction(state, 0, { kind: 'fire', row: 9, col: 5 });
    performAction(state, 1, { kind: 'fire', row: 4, col: 2 }); // miss
    performAction(state, 0, { kind: 'fire', row: 9, col: 4 });
    performAction(state, 1, { kind: 'fire', row: 4, col: 3 });
    performAction(state, 1, { kind: 'fire', row: 4, col: 4 });
    performAction(state, 1, { kind: 'fire', row: 4, col: 5 });

    const view = toClientView(state, 1);
    const action = chooseBotAction(view, () => 0, 'architect');
    expect(action).toEqual({ kind: 'fire', row: 4, col: 6 });
  });

  it('assigns zero heat to cells ruled out by an empty ECHO SCAN', () => {
    const state = createMatchState({ mode: 'ai', overdriveEnabled: true, quickBattle: false });
    setPlayerFleet(state, 0, FLEET);
    setPlayerFleet(state, 1, FLEET);
    // Directly record an empty 2x2 scan at (5,5)-(6,6)
    state.players[0].board.scans.push({ row: 5, col: 5, count: 0, label: '0' });
    const view = toClientView(state, 1);
    const { heat } = computeHeatMap(view);
    expect(heat[5 * 10 + 5]).toBe(0);
    expect(heat[5 * 10 + 6]).toBe(0);
    expect(heat[6 * 10 + 5]).toBe(0);
    expect(heat[6 * 10 + 6]).toBe(0);
  });

  it('completes full solo games across all 3 difficulties without invalid or duplicate shots, with Architect significantly faster than Cadet', () => {
    const simulateShotsToWin = (difficulty: BotDifficulty, seedStart: number): number => {
      let seed = seedStart;
      const rng = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };
      const state = createMatchState({ mode: 'ai', overdriveEnabled: false, quickBattle: false });
      setPlayerFleet(state, 0, generateRandomFleet(rng));
      setPlayerFleet(state, 1, generateRandomFleet(rng));
      state.activePlayer = 1;

      let steps = 0;
      while (state.phase === 'battle' && steps < 110) {
        const view = toClientView(state, 1);
        const action = chooseBotAction(view, rng, difficulty);
        const res = performAction(state, 1, action, rng);
        expect(res.ok).toBe(true);
        state.activePlayer = 1;
        steps += 1;
      }
      expect(state.phase).toBe('finished');
      return steps;
    };

    const trials = 8;
    let cadetSum = 0;
    let architectSum = 0;
    for (let i = 0; i < trials; i += 1) {
      cadetSum += simulateShotsToWin('cadet', 100 + i * 97);
      simulateShotsToWin('operator', 200 + i * 97);
      architectSum += simulateShotsToWin('architect', 100 + i * 97);
    }
    expect(architectSum / trials).toBeLessThan(cadetSum / trials - 12);
  });
});
