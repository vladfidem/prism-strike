import { describe, expect, it } from 'vitest';
import { chooseBotAction } from '../src/game/ai';
import { createMatchState, performAction, setPlayerFleet, toClientView, type PlacedResonator } from '../src/game/engine.mjs';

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

describe('tactical AI opponent', () => {
  it('follows the axis of consecutive unresolved hits', () => {
    const state = createMatchState({ mode: 'ai', overdriveEnabled: false, quickBattle: false });
    setPlayerFleet(state, 0, FLEET);
    setPlayerFleet(state, 1, FLEET);
    // Player 0 misses so player 1 (bot) acts
    performAction(state, 0, { kind: 'fire', row: 9, col: 5 });
    // Bot hits (4,4) and (4,5) on horizontal TITAN CORE
    performAction(state, 1, { kind: 'fire', row: 4, col: 4 });
    performAction(state, 1, { kind: 'fire', row: 4, col: 5 });

    const view = toClientView(state, 1);
    const action = chooseBotAction(view, () => 0);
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
    const action = chooseBotAction(view, () => 0);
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
    const action = chooseBotAction(view, () => 0);
    expect(action).toEqual({ kind: 'fire', row: 4, col: 6 });
  });
});
