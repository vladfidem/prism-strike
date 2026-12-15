import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlacedResonator } from '../src/game/engine.mjs';
import { BoardView, tileLocalPosition } from '../src/scene/board-view';
import { resonatorCenterLocal } from '../src/scene/resonator-meshes';

function stubCanvasDocument(): void {
  vi.stubGlobal('document', {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => null,
    }),
  });
}

function findHologramGroups(board: BoardView): THREE.Group[] {
  const results: THREE.Group[] = [];
  board.group.traverse((obj) => {
    if (
      obj instanceof THREE.Group &&
      obj.children.length > 0 &&
      obj.children.every((c) => c instanceof THREE.LineSegments)
    ) {
      results.push(obj);
    }
  });
  return results;
}

function findEmberGroups(board: BoardView): THREE.Group[] {
  const results: THREE.Group[] = [];
  board.group.traverse((obj) => {
    if (
      obj instanceof THREE.Group &&
      typeof obj.userData?.lift === 'number' &&
      obj.children.length === 2
    ) {
      results.push(obj);
    }
  });
  return results;
}

describe('BoardView hotseat turn-swap synchronization', () => {
  beforeEach(() => {
    stubCanvasDocument();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps miss markers aligned through rest, a bounce and a board swap', () => {
    const board = new BoardView('enemy');
    board.syncShots({ '2,3': 'miss' }, true);
    const markers: THREE.InstancedMesh[] = [];
    board.group.traverse((node) => {
      if (node instanceof THREE.InstancedMesh && node.visible && node.count === 1) markers.push(node);
    });
    expect(markers).toHaveLength(2);
    const [ring, dot] = markers as [THREE.InstancedMesh, THREE.InstancedMesh];
    const step = () => board.update(1, 1 / 60, 1 / 60, false);
    step();
    const restingY = ring.instanceMatrix.array[13]!;
    const version = ring.instanceMatrix.version;
    step();
    expect(ring.instanceMatrix.version).toBe(version);
    board.bounceCell(2, 3);
    step();
    expect(ring.instanceMatrix.array[13]).toBeGreaterThan(restingY);
    expect(dot.instanceMatrix.array[13]).toBe(ring.instanceMatrix.array[13]);
    board.syncShots({}, true);
    expect(ring.visible || dot.visible).toBe(false);
    board.dispose();
  });

  it('repositions shattered holograms when both players shatter a resonator with the same id', () => {
    const board = new BoardView('enemy');
    const p2Spark: PlacedResonator = { id: 'spark-1', type: 'spark', size: 1, row: 9, col: 9, orientation: 'h' };
    const p1Spark: PlacedResonator = { id: 'spark-1', type: 'spark', size: 1, row: 6, col: 0, orientation: 'h' };

    // Player 1 views Player 2's shattered spark-1 at (9, 9)
    board.syncShatteredHolograms([p2Spark], 0xff2bd6);
    let holos = findHologramGroups(board);
    expect(holos).toHaveLength(1);
    const p2Center = resonatorCenterLocal(9, 9, 1, 'h');
    expect(holos[0]!.position.x).toBeCloseTo(p2Center.x, 4);
    expect(holos[0]!.position.z).toBeCloseTo(p2Center.z, 4);

    // Turn switches to Player 2, who sees Player 1's shattered spark-1 at (6, 0)
    board.syncShatteredHolograms([p1Spark], 0xff2bd6);
    holos = findHologramGroups(board);
    expect(holos).toHaveLength(1);
    const p1Center = resonatorCenterLocal(6, 0, 1, 'h');
    expect(holos[0]!.position.x).toBeCloseTo(p1Center.x, 4);
    expect(holos[0]!.position.z).toBeCloseTo(p1Center.z, 4);

    // Turn switches back to Player 1: hologram must return to (9, 9), not remain stuck at (6, 0)
    board.syncShatteredHolograms([p2Spark], 0xff2bd6);
    holos = findHologramGroups(board);
    expect(holos).toHaveLength(1);
    expect(holos[0]!.position.x).toBeCloseTo(p2Center.x, 4);
    expect(holos[0]!.position.z).toBeCloseTo(p2Center.z, 4);

    board.dispose();
  });

  it('restores the burning ember when a cell switches from sunk hit on one board to unsunk hit on the other', () => {
    const board = new BoardView('enemy');
    const p2Prism: PlacedResonator = { id: 'prism-1', type: 'prism', size: 3, row: 0, col: 0, orientation: 'h' };

    // Player 1 sees Player 2's prism-1 at (0,0)-(0,2) shattered (no ember on sunk tiles)
    board.syncShatteredHolograms([p2Prism], 0xff2bd6);
    board.syncShots({ '0,0': 'hit', '0,1': 'hit', '0,2': 'hit' }, true);
    expect(findEmberGroups(board)).toHaveLength(0);

    // Turn switches to Player 2, who has a single non-shattered hit at (0,0) on Player 1's titan-1
    board.syncShatteredHolograms([], 0xff2bd6);
    board.syncShots({ '0,0': 'hit' }, true);

    const embers = findEmberGroups(board);
    expect(embers).toHaveLength(1);
    const cellPos = tileLocalPosition(0, 0);
    expect(embers[0]!.position.x).toBeCloseTo(cellPos.x, 4);
    expect(embers[0]!.position.z).toBeCloseTo(cellPos.z, 4);

    board.dispose();
  });

  it('updates ember vertical lift when own intact resonators uncloak after privacy curtain', () => {
    const board = new BoardView('self');
    const ownTitan: PlacedResonator = { id: 'titan-1', type: 'titan', size: 4, row: 0, col: 0, orientation: 'h' };

    // Privacy curtain hides own resonators while shots are synced
    board.syncResonators([], new Set(), 'cyan', true, { '0,0': 'hit' });
    board.syncShatteredHolograms([], 0xff3355);
    board.syncShots({ '0,0': 'hit' }, true);

    let embers = findEmberGroups(board);
    expect(embers).toHaveLength(1);
    expect(embers[0]!.userData.lift).toBeCloseTo(0.025, 3);

    // Privacy curtain opens and reveals own intact titan-1 underneath the hit cell
    board.syncResonators([ownTitan], new Set(), 'cyan', true, { '0,0': 'hit' });
    board.syncShatteredHolograms([], 0xff3355);
    board.syncShots({ '0,0': 'hit' }, true);

    embers = findEmberGroups(board);
    expect(embers).toHaveLength(1);
    expect(embers[0]!.userData.lift).toBeCloseTo(0.54, 3);

    board.dispose();
  });

  it('recolors active enemy shattered holograms live when switching Arena Theme', () => {
    const board = new BoardView('enemy');
    const spark: PlacedResonator = { id: 'spark-1', type: 'spark', size: 1, row: 2, col: 4, orientation: 'h' };

    board.syncShatteredHolograms([spark], 0xff2bd6);
    const holos = findHologramGroups(board);
    expect(holos).toHaveLength(1);
    const line = holos[0]!.children[0] as THREE.LineSegments;
    const mat = line.material as THREE.LineBasicMaterial;
    const before = mat.color.clone();

    // Switch to Emerald theme (secondaryHex = 0xff6b35, primaryHex = 0x22ff99)
    board.setAccentColor(0xff6b35, 0x22ff99);
    const expected = new THREE.Color(0xff6b35).multiplyScalar(1.85);
    expect(mat.color.r).toBeCloseTo(expected.r, 4);
    expect(mat.color.g).toBeCloseTo(expected.g, 4);
    expect(mat.color.b).toBeCloseTo(expected.b, 4);
    expect(mat.color.equals(before)).toBe(false);

    board.dispose();
  });
});
