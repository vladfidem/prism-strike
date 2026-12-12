import * as THREE from 'three';
import { BOARD_SIZE, type ShotMark } from '../game/engine.mjs';
import { TILE_STEP } from './resonator-meshes';
import type { TechSurfaceMaps } from './textures';

export type TileHighlight = 'none' | 'hover' | 'valid' | 'invalid' | 'scan' | 'ricochet' | 'ghost';

interface PendingRipple {
  delay: number;
  impulse: number;
  flash: number;
  color: THREE.Color;
}

export interface TileCellState {
  index: number;
  row: number;
  col: number;
  baseX: number;
  baseZ: number;
  baseColor: THREE.Color;
  baseEmissive: THREE.Color;
  mark: ShotMark | null;
  offsetY: number;
  velocityY: number;
  targetY: number;
  flash: number;
  flashColor: THREE.Color;
  highlight: TileHighlight;
  markerGroup: THREE.Group | null;
  pendingRipples: PendingRipple[];
}

const COLOR_CYAN = new THREE.Color(0x2ef2ff);
const COLOR_MAGENTA = new THREE.Color(0xff2d8d);
const COLOR_GOLD = new THREE.Color(0xffd644);
const COLOR_INVALID = new THREE.Color(0xff385c);
const COLOR_VALID = new THREE.Color(0x36fff0);
const COLOR_HIT = new THREE.Color(0xff2d8d);

const TILE_COUNT = BOARD_SIZE * BOARD_SIZE;

function createBeveledTileGeometry(): THREE.ExtrudeGeometry {
  const half = 0.4;
  const r = 0.068;
  const shape = new THREE.Shape();
  shape.moveTo(-half + r, -half);
  shape.lineTo(half - r, -half);
  shape.lineTo(half, -half + r);
  shape.lineTo(half, half - r);
  shape.lineTo(half - r, half);
  shape.lineTo(-half + r, half);
  shape.lineTo(-half, half - r);
  shape.lineTo(-half, -half + r);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.22,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.044,
    bevelSegments: 3,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -0.1, 0);

  // Normalize top-face UVs into [0, 1] so machined panel maps align crisply on every tile
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  const pos = geo.attributes.position as THREE.BufferAttribute | undefined;
  if (uv && pos) {
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      uv.setXY(i, px / 0.89 + 0.5, pz / 0.89 + 0.5);
    }
    uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

export function tileLocalPosition(row: number, col: number): THREE.Vector3 {
  const halfGrid = 4.5 * TILE_STEP;
  return new THREE.Vector3(col * TILE_STEP - halfGrid, 0, row * TILE_STEP - halfGrid);
}

/**
 * High-performance 10×10 beveled tile matrix rendered in a single InstancedMesh draw call
 * with per-instance HDR emissive lighting, machined micro-texture, and spring physics.
 */
export class TileGrid {
  readonly mesh: THREE.InstancedMesh;
  readonly cells: TileCellState[][] = [];

  private readonly geo: THREE.ExtrudeGeometry;
  private readonly mat: THREE.MeshStandardMaterial;
  private readonly emissiveArray = new Float32Array(TILE_COUNT * 3);
  private readonly emissiveAttr: THREE.InstancedBufferAttribute;
  private readonly accent: THREE.Color;

  // Scratch objects to guarantee zero heap allocations inside update()
  private readonly dummyMatrix = new THREE.Matrix4();
  private readonly scratchAlbedo = new THREE.Color();
  private readonly scratchEmissive = new THREE.Color();

  constructor(
    side: 'self' | 'enemy',
    accentHex: number,
    techMaps: TechSurfaceMaps,
  ) {
    this.accent = new THREE.Color(accentHex);
    this.geo = createBeveledTileGeometry();
    this.emissiveAttr = new THREE.InstancedBufferAttribute(this.emissiveArray, 3);
    this.emissiveAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('aEmissive', this.emissiveAttr);

    this.mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.72,
      roughness: 0.34,
      roughnessMap: techMaps.roughnessMap,
      bumpMap: techMaps.bumpMap,
      bumpScale: 0.016,
      envMapIntensity: 1.28,
      emissive: 0x000000,
      emissiveIntensity: 1.0,
    });

    this.mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec3 aEmissive;
          varying vec3 vInstanceEmissive;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vInstanceEmissive = aEmissive;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vInstanceEmissive;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          totalEmissiveRadiance += vInstanceEmissive;`,
        );
    };
    this.mat.customProgramCacheKey = () => 'prism-instanced-tile-v1';

    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, TILE_COUNT);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    const halfGrid = 4.5 * TILE_STEP;
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      const rowCells: TileCellState[] = [];
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const index = row * BOARD_SIZE + col;
        const baseX = col * TILE_STEP - halfGrid;
        const baseZ = row * TILE_STEP - halfGrid;
        const checker = (row + col) % 2 === 0;
        const baseColor = new THREE.Color(
          side === 'self' ? (checker ? 0x13264a : 0x0e1c38) : checker ? 0x2b1945 : 0x211336,
        );
        const baseEmissive = new THREE.Color(side === 'self' ? 0x07263a : 0x3f0f2e);

        this.dummyMatrix.makeTranslation(baseX, 0, baseZ);
        this.mesh.setMatrixAt(index, this.dummyMatrix);
        this.mesh.setColorAt(index, baseColor);
        this.emissiveArray[index * 3] = baseEmissive.r * 0.6;
        this.emissiveArray[index * 3 + 1] = baseEmissive.g * 0.6;
        this.emissiveArray[index * 3 + 2] = baseEmissive.b * 0.6;

        rowCells.push({
          index,
          row,
          col,
          baseX,
          baseZ,
          baseColor,
          baseEmissive,
          mark: null,
          offsetY: 0,
          velocityY: 0,
          targetY: 0,
          flash: 0,
          flashColor: new THREE.Color(accentHex),
          highlight: 'none',
          markerGroup: null,
          pendingRipples: [],
        });
      }
      this.cells.push(rowCells);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.emissiveAttr.needsUpdate = true;
  }

  getCell(row: number, col: number): TileCellState | undefined {
    return this.cells[row]?.[col];
  }

  clearHighlights(): void {
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        this.cells[row]![col]!.highlight = 'none';
      }
    }
  }

  applyWaveImpulse(originRow: number, originCol: number, strength: number, radius: number, colorHex: number): void {
    const color = new THREE.Color(colorHex);
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const dist = Math.hypot(row - originRow, col - originCol);
        if (dist > radius) continue;
        const falloff = 1 - dist / (radius + 0.35);
        this.cells[row]![col]!.pendingRipples.push({
          delay: dist * 0.045,
          impulse: -strength * falloff,
          flash: Math.min(1.3, falloff * 1.15),
          color,
        });
      }
    }
  }

  bounceCell(row: number, col: number, velocity = 3.2, colorHex?: number): void {
    const cell = this.cells[row]?.[col];
    if (!cell) return;
    cell.velocityY += velocity;
    if (colorHex !== undefined) {
      cell.flash = Math.max(cell.flash, 0.75);
      cell.flashColor.setHex(colorHex);
    }
  }

  update(
    time: number,
    dt: number,
    reducedMotion: boolean,
    activeTurnBoost: number,
    ghostRow: number,
    ghostCol: number,
  ): void {
    const breathScale = reducedMotion ? 0.15 : 1;
    const matElements = this.dummyMatrix.elements;
    const eArr = this.emissiveArray;

    // Reset scratch translation matrix once
    this.dummyMatrix.identity();

    for (let row = 0; row < BOARD_SIZE; row += 1) {
      const rowCells = this.cells[row]!;
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const cell = rowCells[col]!;

        for (let i = cell.pendingRipples.length - 1; i >= 0; i -= 1) {
          const r = cell.pendingRipples[i]!;
          r.delay -= dt;
          if (r.delay <= 0) {
            cell.velocityY += r.impulse;
            cell.flash = Math.max(cell.flash, r.flash);
            cell.flashColor.copy(r.color);
            cell.pendingRipples.splice(i, 1);
          }
        }

        const isGhost = ghostRow === row && ghostCol === col;
        let desiredY = cell.targetY;
        const wave = Math.sin(time * 1.9 - (row + col) * 0.42);
        if (cell.mark === null) {
          desiredY += wave * 0.022 * breathScale;
        }

        if (cell.highlight === 'hover') desiredY += 0.155;
        else if (cell.highlight === 'valid') desiredY += 0.18;
        else if (cell.highlight === 'invalid') desiredY += 0.11;
        else if (cell.highlight === 'scan') desiredY += 0.15;
        else if (cell.highlight === 'ricochet') desiredY += 0.09;
        else if (isGhost) desiredY += 0.11;

        const stiffness = 195;
        const damping = 12.5;
        const accel = (desiredY - cell.offsetY) * stiffness - cell.velocityY * damping;
        cell.velocityY += accel * dt;
        cell.offsetY += cell.velocityY * dt;

        // Fast direct translation matrix update
        matElements[12] = cell.baseX;
        matElements[13] = cell.offsetY;
        matElements[14] = cell.baseZ;
        this.mesh.setMatrixAt(cell.index, this.dummyMatrix);

        if (cell.markerGroup) {
          cell.markerGroup.position.y = cell.offsetY + (cell.mark === 'hit' ? 0.22 : 0.21);
          if (cell.mark === 'hit') {
            const ember = cell.markerGroup.children[1];
            if (ember) {
              ember.rotation.y = time * 3.2 + row;
              ember.position.y = 0.15 + Math.sin(time * 5 + col) * 0.04;
            }
          }
        }

        const waveGlow = (wave * 0.5 + 0.5) * 0.24 + activeTurnBoost * 0.2;
        this.scratchAlbedo.copy(cell.baseColor);
        this.scratchEmissive.copy(cell.baseEmissive);
        let emissiveIntensity = 0.56 + waveGlow;

        if (cell.mark === 'miss') {
          this.scratchAlbedo.multiplyScalar(0.55);
          emissiveIntensity = 0.18;
        } else if (cell.mark === 'cleared') {
          this.scratchAlbedo.multiplyScalar(0.72);
          emissiveIntensity = 0.24;
        } else if (cell.mark === 'hit') {
          this.scratchEmissive.copy(COLOR_HIT);
          emissiveIntensity = 0.78 + Math.sin(time * 6 + row * 1.3) * 0.18;
        }

        if (cell.highlight === 'hover') {
          this.scratchEmissive.copy(this.accent).lerp(COLOR_GOLD, 0.38);
          emissiveIntensity = 1.42;
        } else if (cell.highlight === 'valid') {
          this.scratchEmissive.copy(COLOR_VALID);
          emissiveIntensity = 1.32;
        } else if (cell.highlight === 'invalid') {
          this.scratchEmissive.copy(COLOR_INVALID);
          emissiveIntensity = 1.38;
        } else if (cell.highlight === 'scan') {
          this.scratchEmissive.copy(COLOR_CYAN).lerp(COLOR_GOLD, 0.45);
          emissiveIntensity = 1.24;
        } else if (cell.highlight === 'ricochet') {
          this.scratchEmissive.copy(COLOR_GOLD);
          emissiveIntensity = 0.96 + Math.sin(time * 12) * 0.26;
        } else if (isGhost) {
          this.scratchEmissive.copy(COLOR_MAGENTA);
          emissiveIntensity = 1.22;
        }

        if (cell.flash > 0.005) {
          cell.flash = Math.max(0, cell.flash - dt * 2.5);
          this.scratchEmissive.lerp(cell.flashColor, Math.min(1, cell.flash));
          emissiveIntensity += cell.flash * 1.75;
        }

        this.mesh.setColorAt(cell.index, this.scratchAlbedo);
        const i3 = cell.index * 3;
        eArr[i3] = this.scratchEmissive.r * emissiveIntensity;
        eArr[i3 + 1] = this.scratchEmissive.g * emissiveIntensity;
        eArr[i3 + 2] = this.scratchEmissive.b * emissiveIntensity;
      }
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.emissiveAttr.needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
