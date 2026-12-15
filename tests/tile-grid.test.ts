import { expect, it } from 'vitest';
import { TileGrid } from '../src/scene/tile-grid';

it('keeps settled tile buffers resident while rims pulse and updates them for movement and marks', () => {
  const grid = new TileGrid('self', 0x12f2ff);
  const step = (t: number) => grid.update(t, 1 / 60, false, 1, -1, -1);
  const { mesh, rimMesh } = grid;
  step(0);
  const transforms = mesh.instanceMatrix.version;
  const colors = mesh.instanceColor!.version;
  const glow = rimMesh.instanceColor!.version;
  step(1);
  expect(mesh.instanceMatrix.version).toBe(transforms);
  expect(mesh.instanceColor!.version).toBe(colors);
  expect(rimMesh.instanceColor!.version).toBeGreaterThan(glow);

  const cell = grid.cells[2]![3]!;
  cell.mark = 'miss';
  grid.bounceCell(2, 3);
  step(2);
  expect(mesh.instanceMatrix.version).toBeGreaterThan(transforms);
  expect(mesh.instanceColor!.version).toBeGreaterThan(colors);
  const y = cell.index * 16 + 13;
  expect(mesh.instanceMatrix.array[y]).toBeCloseTo(3.2 * (1 - 14.5 / 60) / 60, 6);
  expect(rimMesh.instanceMatrix.array[y]).toBe(mesh.instanceMatrix.array[y]);
  grid.resetTransientFx();
  step(3);
  expect(rimMesh.instanceMatrix.array[y]).toBe(0);
  grid.dispose();
});
