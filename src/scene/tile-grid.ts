import * as THREE from 'three';
import { BOARD_SIZE, type ShotMark } from '../game/engine.mjs';
import { createNeonRimMaterial } from './neon-rim-material';
import { TILE_STEP } from './resonator-meshes';

export type TileHighlight = 'none' | 'hover' | 'valid' | 'invalid' | 'scan' | 'ricochet' | 'ghost';

interface WaveRipple {
  originRow: number;
  originCol: number;
  amp: number;
  speed: number;
  t0: number;
}

export interface TileCellState {
  index: number;
  row: number;
  col: number;
  baseX: number;
  baseZ: number;
  mark: ShotMark | null;
  sunk: boolean;
  offsetY: number;
  velocityY: number;
  waveY: number;
  targetY: number;
  flash: number;
  flashColor: THREE.Color;
  highlight: TileHighlight;
  markerGroup: THREE.Group | null;
}

const COLOR_GOLD = new THREE.Color(0xffd644);
const COLOR_INVALID = new THREE.Color(0xff2a3a);
const COLOR_VALID = new THREE.Color(0x7dfff0);
const COLOR_HIT = new THREE.Color(0xff3355);
const COLOR_VOID = new THREE.Color(0x3d63ff);
const COLOR_CLEARED = new THREE.Color(0x334d82);
const COLOR_WHITE = new THREE.Color(0xffffff);
const COLOR_TILE_BASE = new THREE.Color(0x111324);

const TILE_COUNT = BOARD_SIZE * BOARD_SIZE;
const TILE_W = 0.82;
const RIM_QUAD_SIZE = TILE_W + 0.14;
const BEVEL = 0.055;
const DEPTH = 0.2;
const TOP_OFFSET = DEPTH + BEVEL;

function createRoundedRectShape(width: number, radius: number): THREE.Shape {
  const h = width / 2;
  const s = new THREE.Shape();
  s.moveTo(-h + radius, -h);
  s.lineTo(h - radius, -h);
  s.quadraticCurveTo(h, -h, h, -h + radius);
  s.lineTo(h, h - radius);
  s.quadraticCurveTo(h, h, h - radius, h);
  s.lineTo(-h + radius, h);
  s.quadraticCurveTo(-h, h, -h, h - radius);
  s.lineTo(-h, -h + radius);
  s.quadraticCurveTo(-h, -h, -h + radius, -h);
  return s;
}

let sharedTileGeo: THREE.ExtrudeGeometry | null = null;
let sharedRimGeo: THREE.PlaneGeometry | null = null;
let sharedRefCount = 0;

function acquireTileGeometries(): { tile: THREE.ExtrudeGeometry; rim: THREE.PlaneGeometry } {
  if (!sharedTileGeo || !sharedRimGeo) {
    sharedTileGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(TILE_W, 0.1), {
      depth: DEPTH,
      bevelEnabled: true,
      bevelThickness: BEVEL,
      bevelSize: BEVEL,
      bevelSegments: 2,
      curveSegments: 5,
    });
    sharedTileGeo.rotateX(-Math.PI / 2);
    sharedTileGeo.translate(0, -TOP_OFFSET, 0); // Top face sits flush at y = 0

    sharedRimGeo = new THREE.PlaneGeometry(RIM_QUAD_SIZE, RIM_QUAD_SIZE);
    sharedRimGeo.rotateX(-Math.PI / 2);
    sharedRimGeo.translate(0, 0.006, 0);
  }
  sharedRefCount += 1;
  return { tile: sharedTileGeo, rim: sharedRimGeo };
}

function releaseTileGeometries(): void {
  sharedRefCount = Math.max(0, sharedRefCount - 1);
  if (sharedRefCount === 0) {
    sharedTileGeo?.dispose();
    sharedRimGeo?.dispose();
    sharedTileGeo = null;
    sharedRimGeo = null;
  }
}

export function tileLocalPosition(row: number, col: number): THREE.Vector3 {
  const halfGrid = 4.5 * TILE_STEP;
  return new THREE.Vector3(col * TILE_STEP - halfGrid, 0, row * TILE_STEP - halfGrid);
}

/**
 * Dual-InstancedMesh 10×10 beveled matrix (2 draw calls per board):
 * - Lightweight dark metallic beveled tiles (MeshStandardMaterial, no clearcoat/bump overhead)
 * - Unlit HDR neon rims (MeshBasicMaterial, toneMapped: false) for razor-sharp glowing borders
 *   that breathe gently below bloom threshold at rest and flare brightly on hover/impacts.
 */
export class TileGrid {
  readonly group = new THREE.Group();
  readonly mesh: THREE.InstancedMesh;
  readonly rimMesh: THREE.InstancedMesh;
  readonly cells: TileCellState[][] = [];

  private readonly side: 'self' | 'enemy';
  private readonly tileMat: THREE.MeshStandardMaterial;
  private readonly rimMat: THREE.ShaderMaterial;
  private readonly accent: THREE.Color;
  private readonly opponentAccent: THREE.Color;
  private readonly sunkColor: THREE.Color;
  private readonly waves: WaveRipple[] = [];
  private lastTime = 0;

  // Scratch objects to guarantee zero heap allocations inside update()
  private readonly scratchTileColor = new THREE.Color();
  private readonly scratchRimColor = new THREE.Color();

  constructor(side: 'self' | 'enemy', accentHex: number, opponentAccentHex = side === 'self' ? 0xff2bd6 : 0x12f2ff) {
    this.side = side;
    this.accent = new THREE.Color(accentHex);
    this.opponentAccent = new THREE.Color(opponentAccentHex);
    this.sunkColor = new THREE.Color(accentHex).lerp(COLOR_WHITE, 0.42);
    const { tile, rim } = acquireTileGeometries();

    this.tileMat = new THREE.MeshStandardMaterial({
      color: COLOR_TILE_BASE.clone().lerp(this.accent, 0.14),
      metalness: 0.78,
      roughness: 0.28,
      envMapIntensity: 1.15,
      fog: false,
    });
    this.rimMat = createNeonRimMaterial({
      halfSize: (TILE_W - 0.016 + (TILE_W - 0.156)) / 4,
      cornerRadius: 0.072,
      halfWidth: 0.035,
      quadHalfSize: RIM_QUAD_SIZE / 2,
    });

    this.mesh = new THREE.InstancedMesh(tile, this.tileMat, TILE_COUNT);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    this.rimMesh = new THREE.InstancedMesh(rim, this.rimMat, TILE_COUNT);
    // Rims have a fixed offset in their geometry and always follow the same transform.
    this.rimMesh.instanceMatrix = this.mesh.instanceMatrix;
    this.rimMesh.frustumCulled = false;

    this.group.add(this.mesh, this.rimMesh);

    const halfGrid = 4.5 * TILE_STEP;
    const matrix = new THREE.Matrix4();
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      const rowCells: TileCellState[] = [];
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const index = row * BOARD_SIZE + col;
        const baseX = col * TILE_STEP - halfGrid;
        const baseZ = row * TILE_STEP - halfGrid;

        this.mesh.setMatrixAt(index, matrix.makeTranslation(baseX, 0, baseZ));
        this.mesh.setColorAt(index, COLOR_WHITE);
        this.rimMesh.setColorAt(index, this.accent);

        rowCells.push({
          index,
          row,
          col,
          baseX,
          baseZ,
          mark: null,
          sunk: false,
          offsetY: 0,
          velocityY: 0,
          waveY: 0,
          targetY: 0,
          flash: 0,
          flashColor: new THREE.Color(accentHex),
          highlight: 'none',
          markerGroup: null,
        });
      }
      this.cells.push(rowCells);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    if (this.rimMesh.instanceColor) this.rimMesh.instanceColor.needsUpdate = true;
  }

  setAccentColor(hex: number, opponentHex?: number): void {
    this.accent.setHex(hex);
    if (opponentHex !== undefined) {
      this.opponentAccent.setHex(opponentHex);
    }
    this.sunkColor.copy(this.accent).lerp(COLOR_WHITE, 0.42);
    this.tileMat.color.copy(COLOR_TILE_BASE).lerp(this.accent, 0.14);
  }

  getCell(row: number, col: number): TileCellState | undefined {
    return this.cells[row]?.[col];
  }

  heightAt(row: number, col: number): number {
    const cell = this.cells[row]?.[col];
    if (!cell) return 0;
    return cell.offsetY + cell.waveY;
  }

  clearHighlights(): void {
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        this.cells[row]![col]!.highlight = 'none';
      }
    }
  }

  /** Clears residual shockwaves, rim flashes, and spring bounce velocities on viewer/board swaps. */
  resetTransientFx(): void {
    this.waves.length = 0;
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      const rowCells = this.cells[row]!;
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const cell = rowCells[col]!;
        cell.flash = 0;
        cell.waveY = 0;
        cell.velocityY = 0;
        cell.offsetY = cell.targetY;
      }
    }
  }

  /** Continuous trampoline radial shockwave across neighboring tiles. */
  applyWaveImpulse(originRow: number, originCol: number, strength: number, radius: number, colorHex: number): void {
    const amp = -Math.min(1.15, Math.max(0.14, strength * 0.1));
    const speed = Math.max(7.5, Math.min(11.5, 6.5 + radius * 1.1));
    this.waves.push({ originRow, originCol, amp, speed, t0: this.lastTime });
    if (this.waves.length > 8) this.waves.shift();

    // Immediate luminous flash around epicenter
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const dist = Math.hypot(row - originRow, col - originCol);
        if (dist > radius * 0.72) continue;
        const falloff = 1 - dist / (radius * 0.72 + 0.25);
        const cell = this.cells[row]![col]!;
        cell.flash = Math.max(cell.flash, Math.min(2.2, falloff * (strength > 7 ? 2.1 : 1.35)));
        cell.flashColor.setHex(colorHex);
      }
    }
  }

  bounceCell(row: number, col: number, velocity = 3.2, colorHex?: number): void {
    const cell = this.cells[row]?.[col];
    if (!cell) return;
    cell.velocityY += velocity;
    if (colorHex !== undefined) {
      cell.flash = Math.max(cell.flash, 0.9);
      cell.flashColor.setHex(colorHex);
    }
  }

  /** Returns whether any tile moved so the board can reposition its markers. */
  update(
    time: number,
    dt: number,
    reducedMotion: boolean,
    activeTurnBoost: number,
    ghostRow: number,
    ghostCol: number,
  ): boolean {
    this.lastTime = time;
    const transforms = this.mesh.instanceMatrix;
    const colors = this.mesh.instanceColor!;
    let moved = false;
    let tinted = false;

    // Prune expired trampoline waves
    for (let i = this.waves.length - 1; i >= 0; i -= 1) {
      if (time - this.waves[i]!.t0 >= 2.4) {
        this.waves.splice(i, 1);
      }
    }

    // Subtle dimming when the other board has active focus, without losing clarity
    const dimFactor = 0.8 + activeTurnBoost * 0.2;
    const breathScale = reducedMotion ? 0.15 : 1;

    for (let row = 0; row < BOARD_SIZE; row += 1) {
      const rowCells = this.cells[row]!;
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const cell = rowCells[col]!;

        // Sum active continuous shockwaves
        let waveY = 0;
        if (!reducedMotion && this.waves.length > 0) {
          for (let wIdx = 0; wIdx < this.waves.length; wIdx += 1) {
            const w = this.waves[wIdx]!;
            const age = time - w.t0;
            const front = age * w.speed;
            const dx = col - w.originCol;
            const dy = row - w.originRow;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist > front) continue;
            const behind = front - dist;
            const env = Math.exp(-age * 2.25);
            waveY += (w.amp * env * Math.sin(behind * 1.9) * Math.exp(-behind * 0.38)) / (1 + dist * 0.24);
          }
        }
        cell.waveY = waveY;

        const isGhost = ghostRow === row && ghostCol === col;
        let desiredY = cell.targetY;
        const breath = 0.5 + 0.5 * Math.sin(time * 1.7 - (row + col) * 0.48);

        if (cell.highlight === 'hover') desiredY += 0.14;
        else if (cell.highlight === 'valid') desiredY += 0.17;
        else if (cell.highlight === 'invalid') desiredY += 0.11;
        else if (cell.highlight === 'scan') desiredY += 0.14;
        else if (cell.highlight === 'ricochet') desiredY += 0.09;
        else if (isGhost) desiredY += 0.11;

        const stiffness = 210;
        const damping = 14.5;
        const accel = (desiredY - cell.offsetY) * stiffness - cell.velocityY * damping;
        cell.velocityY += accel * dt;
        cell.offsetY += cell.velocityY * dt;

        const yPos = cell.offsetY + waveY;
        // Only the Y translation changes. Compare at GPU precision, keeping physics in doubles.
        const yIndex = cell.index * 16 + 13;
        if (transforms.array[yIndex] !== Math.fround(yPos)) {
          transforms.array[yIndex] = yPos;
          moved = true;
        }

        if (cell.markerGroup) {
          const lift = (cell.markerGroup.userData.lift as number | undefined) ?? 0.02;
          cell.markerGroup.position.y = yPos + lift;
        }

        // Luminance-balanced HDR rim glow: cyan & magenta tiles share the same delicate neon bloom feel
        const idleLumComp = this.side === 'enemy' ? 1.85 : 1.0;
        let rimIntensity: number;
        if (cell.sunk) {
          this.scratchRimColor.copy(this.sunkColor);
          rimIntensity = 1.15 + breath * 0.28 * breathScale;
        } else if (cell.mark === 'hit') {
          this.scratchRimColor.copy(COLOR_HIT);
          rimIntensity = 1.95 + Math.sin(time * 21 + cell.index * 1.7) * 0.36 * breathScale;
        } else if (cell.mark === 'miss') {
          this.scratchRimColor.copy(COLOR_VOID);
          rimIntensity = 0.62 + breath * 0.18 * breathScale;
        } else if (cell.mark === 'cleared') {
          this.scratchRimColor.copy(COLOR_CLEARED);
          rimIntensity = 0.42 + breath * 0.12 * breathScale;
        } else {
          this.scratchRimColor.copy(this.accent);
          rimIntensity = (0.74 + breath * 0.36 * breathScale) * idleLumComp;
        }

        if (cell.highlight === 'hover') {
          this.scratchRimColor.copy(this.accent).lerp(COLOR_WHITE, 0.25);
          rimIntensity = 2.05;
        } else if (cell.highlight === 'valid') {
          this.scratchRimColor.copy(COLOR_VALID);
          rimIntensity = 2.25;
        } else if (cell.highlight === 'invalid') {
          this.scratchRimColor.copy(COLOR_INVALID);
          rimIntensity = 2.4;
        } else if (cell.highlight === 'scan') {
          this.scratchRimColor.copy(COLOR_VALID);
          rimIntensity = 1.9;
        } else if (cell.highlight === 'ricochet') {
          this.scratchRimColor.copy(COLOR_GOLD);
          rimIntensity = 1.5 + Math.sin(time * 12) * 0.3 * breathScale;
        } else if (isGhost) {
          this.scratchRimColor.copy(this.opponentAccent);
          rimIntensity = 1.85;
        }

        if (cell.flash > 0.008) {
          cell.flash *= Math.exp(-dt * 5.2);
          this.scratchRimColor.lerp(cell.flashColor, Math.min(0.85, cell.flash * 0.7));
          this.scratchRimColor.lerp(COLOR_WHITE, Math.min(0.6, cell.flash * 0.35));
          rimIntensity += cell.flash * 2.2;
        } else {
          cell.flash = 0;
        }

        this.scratchRimColor.multiplyScalar(rimIntensity * dimFactor);
        this.rimMesh.setColorAt(cell.index, this.scratchRimColor);

        // Tile body tint (subtle checker depth + state shading)
        const checker = (row + col) % 2 === 0 ? 1.0 : 0.86;
        if (cell.sunk) {
          this.scratchTileColor.setRGB(1.15, 0.68, 1.28);
        } else if (cell.mark === 'hit') {
          this.scratchTileColor.setRGB(1.55, 0.44, 0.56);
        } else if (cell.mark === 'miss') {
          this.scratchTileColor.setRGB(0.36, 0.42, 0.74);
        } else if (cell.mark === 'cleared') {
          this.scratchTileColor.setRGB(0.5, 0.56, 0.72);
        } else {
          this.scratchTileColor.setRGB(checker, checker, checker);
        }
        this.scratchTileColor.multiplyScalar(dimFactor);
        const { r, g, b } = this.scratchTileColor;
        if (colors.getX(cell.index) !== Math.fround(r) ||
            colors.getY(cell.index) !== Math.fround(g) ||
            colors.getZ(cell.index) !== Math.fround(b)) {
          colors.setXYZ(cell.index, r, g, b);
          tinted = true;
        }
      }
    }

    if (moved) transforms.needsUpdate = true;
    if (tinted) colors.needsUpdate = true;
    if (this.rimMesh.instanceColor) this.rimMesh.instanceColor.needsUpdate = true;
    return moved;
  }

  dispose(): void {
    this.mesh.dispose();
    this.rimMesh.dispose();
    this.tileMat.dispose();
    this.rimMat.dispose();
    releaseTileGeometries();
  }
}
