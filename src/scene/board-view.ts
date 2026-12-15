import * as THREE from 'three';
import {
  BOARD_SIZE,
  coordKey,
  getResonatorCells,
  type EchoScanEntry,
  type GridCoord,
  type Orientation,
  type PlacedResonator,
  type ResonatorType,
  type ShotMark,
} from '../game/engine.mjs';
import {
  TILE_STEP,
  createResonatorMesh,
  createShatteredHologram,
  orientationToYaw,
  resonatorCenterLocal,
  type AnimatedResonatorHandle,
} from './resonator-meshes';
import { buildNeonRectFrame, createNeonTubeMaterial } from './neon-tube';
import { LaserReticle } from './reticle';
import {
  acquireScanBadgeTexture,
  createRulerTexture,
  releaseScanBadgeTexture,
} from './textures';
import { TileGrid, tileLocalPosition, type TileCellState } from './tile-grid';

export type BoardSide = 'self' | 'enemy';
export type TargetTool = 'fire' | 'scan' | 'ricochet';

interface ScanOverlayHandle {
  key: string;
  label: string;
  group: THREE.Group;
  dispose: () => void;
}

interface HologramEntry {
  data: PlacedResonator;
  cells: GridCoord[];
  group: THREE.Group;
  setColor: (nextHex: number) => void;
  update: (time: number, lift?: number) => void;
  dispose: () => void;
}

interface ActiveEmber {
  group: THREE.Group;
  flame: THREE.Mesh;
  core: THREE.Mesh;
  row: number;
  col: number;
  seed: number;
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
const NUMBERS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

const COLOR_VOID_RING = 0x3d63ff;
const COLOR_CLEARED_MARK = 0x415e96;
const COLOR_EMBER_FLAME = 0xff8a3d;
const COLOR_EMBER_CORE = 0xff3355;

function hologramPlacementKey(r: PlacedResonator): string {
  return `${r.id}:${r.type}:${r.size}:${r.row},${r.col}:${r.orientation}`;
}

function createCornerBracketReticle(span: number, colorHex: number): { group: THREE.Group; dispose: () => void } {
  const group = new THREE.Group();
  const half = span / 2;
  const arm = Math.min(0.28, span * 0.24);
  const thick = 0.044;
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(colorHex).multiplyScalar(1.3),
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });

  const barH = new THREE.PlaneGeometry(arm, thick);
  barH.rotateX(-Math.PI / 2);
  const barV = new THREE.PlaneGeometry(thick, arm);
  barV.rotateX(-Math.PI / 2);

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const h = new THREE.Mesh(barH, mat);
      h.position.set(sx * (half - arm / 2), 0, sz * half);
      const v = new THREE.Mesh(barV, mat);
      v.position.set(sx * half, 0, sz * (half - arm / 2));
      group.add(h, v);
    }
  }
  return {
    group,
    dispose() {
      barH.dispose();
      barV.dispose();
      mat.dispose();
    },
  };
}

export { tileLocalPosition };

export class BoardView {
  readonly group = new THREE.Group();
  readonly side: BoardSide;
  readonly hitPlane: THREE.Mesh;

  private accentHex: number;
  private opponentAccentHex: number;
  private readonly accentColor: THREE.Color;
  private readonly anisotropy: number;
  private readonly tileGrid: TileGrid;

  private readonly voidRingGeo: THREE.RingGeometry;
  private readonly voidDotGeo: THREE.CircleGeometry;
  private readonly clearedGeo: THREE.RingGeometry;
  private readonly emberFlameGeo: THREE.CylinderGeometry;
  private readonly emberCoreGeo: THREE.OctahedronGeometry;
  private readonly emberFlameMat: THREE.MeshBasicMaterial;
  private readonly emberCoreMat: THREE.MeshBasicMaterial;
  private readonly voidRingInstanced: THREE.InstancedMesh;
  private readonly voidDotInstanced: THREE.InstancedMesh;
  private readonly clearedInstanced: THREE.InstancedMesh;

  private readonly resonatorLayer = new THREE.Group();
  private readonly hologramLayer = new THREE.Group();
  private readonly scanLayer = new THREE.Group();
  private readonly markerLayer = new THREE.Group();
  private readonly previewLayer = new THREE.Group();
  private readonly tempShatterLayer = new THREE.Group();

  private readonly resonators = new Map<
    string,
    { data: PlacedResonator; cells: GridCoord[]; handle: AnimatedResonatorHandle }
  >();
  private readonly occupiedCells = new Set<string>();
  private readonly holograms = new Map<string, HologramEntry>();
  private readonly prebuiltHolograms = new Map<string, HologramEntry>();
  private readonly scanOverlays = new Map<string, ScanOverlayHandle>();
  private readonly embers = new Map<number, ActiveEmber>();

  private previewHandle: AnimatedResonatorHandle | null = null;
  private lastPreviewKey = '';

  private readonly targetReticle: LaserReticle;
  private readonly ghostReticle: LaserReticle;
  private ghostCoord: GridCoord | null = null;

  private readonly cloakMesh: THREE.Mesh;
  private readonly cloakMat: THREE.MeshBasicMaterial;
  private readonly colRulerMat: THREE.MeshBasicMaterial;
  private readonly rowRulerMat: THREE.MeshBasicMaterial;
  private readonly rimTubeMat: THREE.ShaderMaterial;
  private readonly strutTubeMat: THREE.ShaderMaterial;
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];
  private readonly extraDisposers: Array<() => void> = [];

  private readonly goalPos = new THREE.Vector3();
  private shown = 1;
  private showGoal = 1;
  private activeTurnBoost = 1;
  private activeTurnCurrent = 1;

  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchMarkerMat = new THREE.Matrix4();

  constructor(side: BoardSide, anisotropy = 4) {
    this.side = side;
    this.anisotropy = anisotropy;
    this.accentHex = side === 'self' ? 0x12f2ff : 0xff2bd6;
    this.opponentAccentHex = side === 'self' ? 0xff2bd6 : 0x12f2ff;
    this.accentColor = new THREE.Color(this.accentHex);

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.ownedGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.ownedMaterials.push(m);
      return m;
    };

    const gridSpan = BOARD_SIZE * TILE_STEP;
    const frameSpan = gridSpan + 2.02;

    // Floating deep-obsidian hover baseplate suspended beneath the kinetic tile matrix
    // Leaves open space under the 10×10 grid so sunken miss tiles & VOID rings remain fully visible
    const underPlate = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(frameSpan + 0.16, 0.28, frameSpan + 0.16)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x070818, metalness: 0.88, roughness: 0.42, fog: false })),
    );
    underPlate.position.y = -1.16;
    // Draw the opaque base after the tiles so covered fragments fail the depth test early.
    underPlate.renderOrder = 1;
    this.group.add(underPlate);

    // Smooth cylindrical HDR neon perimeter tubes with analytical soft edges and fog disabled
    // so glow stays completely steady from near to far edge at every camera zoom level.
    const initialRailIntensity = side === 'self' ? 1.52 : 2.85;
    this.rimTubeMat = trackMat(createNeonTubeMaterial(this.accentColor, initialRailIntensity, 0.036));
    this.strutTubeMat = trackMat(createNeonTubeMaterial(this.accentColor, initialRailIntensity, 0.024));
    const railSpan = frameSpan + 0.08;
    buildNeonRectFrame(this.group, {
      width: railSpan,
      depth: railSpan,
      y: -0.28,
      radius: 0.036,
      material: this.rimTubeMat,
      strutMaterial: this.strutTubeMat,
      strutHeight: 0.88,
      strutY: -0.72,
      strutRadius: 0.024,
      trackGeo,
    });

    // HiDPI coordinate rulers cleanly clear of the glowing perimeter rail at both desktop & portrait camera pitches.
    // Rendered in white so material tinting follows live Arena Theme switches with zero canvas redraws.
    const colTex = createRulerTexture(LETTERS, true, '#ffffff', anisotropy);
    const rowTex = createRulerTexture(NUMBERS, false, '#ffffff', anisotropy);
    this.ownedTextures.push(colTex, rowTex);
    const rulerTint = this.accentColor.clone().lerp(new THREE.Color(0xffffff), 0.56);

    this.colRulerMat = trackMat(
      new THREE.MeshBasicMaterial({ map: colTex, color: rulerTint.clone(), transparent: true, depthWrite: false, fog: false }),
    );
    const colStrip = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(gridSpan, 0.52)),
      this.colRulerMat,
    );
    colStrip.rotation.x = -Math.PI / 2;
    colStrip.position.set(0, 0.06, -gridSpan / 2 - 0.34);
    colStrip.renderOrder = 2;
    this.group.add(colStrip);

    this.rowRulerMat = trackMat(
      new THREE.MeshBasicMaterial({ map: rowTex, color: rulerTint.clone(), transparent: true, depthWrite: false, fog: false }),
    );
    const rowStrip = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(0.54, gridSpan)),
      this.rowRulerMat,
    );
    rowStrip.rotation.x = -Math.PI / 2;
    rowStrip.position.set(-gridSpan / 2 - 0.44, 0.06, 0);
    rowStrip.renderOrder = 2;
    this.group.add(rowStrip);

    // Dual-InstancedMesh 10×10 beveled tile matrix + HDR neon rims (2 draw calls total!)
    this.tileGrid = new TileGrid(side, this.accentHex, this.opponentAccentHex);
    this.group.add(this.tileGrid.group);

    // Shared socket marker & hit-ember geometries + instanced shot markers (<=3 draw calls per board)
    const maxCells = BOARD_SIZE * BOARD_SIZE;
    this.voidRingGeo = trackGeo(new THREE.RingGeometry(0.18, 0.29, 36));
    this.voidRingGeo.rotateX(-Math.PI / 2);
    this.voidDotGeo = trackGeo(new THREE.CircleGeometry(0.065, 18));
    this.voidDotGeo.rotateX(-Math.PI / 2);
    this.clearedGeo = trackGeo(new THREE.RingGeometry(0.08, 0.135, 4));
    this.clearedGeo.rotateX(-Math.PI / 2);
    this.emberFlameGeo = trackGeo(new THREE.CylinderGeometry(0.04, 0.135, 0.72, 10, 1, true));
    this.emberFlameGeo.translate(0, 0.36, 0);
    this.emberCoreGeo = trackGeo(new THREE.OctahedronGeometry(0.095, 0));

    const voidColor = new THREE.Color(COLOR_VOID_RING).multiplyScalar(1.55);
    const voidRingMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: voidColor,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    const voidDotMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: voidColor.clone().multiplyScalar(1.4),
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    const clearedMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(COLOR_CLEARED_MARK).multiplyScalar(1.2),
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    this.emberFlameMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(COLOR_EMBER_FLAME).multiplyScalar(2.4),
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
        side: THREE.DoubleSide,
      }),
    );
    this.emberCoreMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(COLOR_EMBER_CORE).multiplyScalar(3.6),
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );

    this.voidRingInstanced = new THREE.InstancedMesh(this.voidRingGeo, voidRingMat, maxCells);
    this.voidRingInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.voidRingInstanced.frustumCulled = false;
    this.voidRingInstanced.count = 0;
    this.voidRingInstanced.visible = false;

    this.voidDotInstanced = new THREE.InstancedMesh(this.voidDotGeo, voidDotMat, maxCells);
    this.voidDotInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.voidDotInstanced.frustumCulled = false;
    this.voidDotInstanced.count = 0;
    this.voidDotInstanced.visible = false;

    this.clearedInstanced = new THREE.InstancedMesh(this.clearedGeo, clearedMat, maxCells);
    this.clearedInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.clearedInstanced.frustumCulled = false;
    this.clearedInstanced.count = 0;
    this.clearedInstanced.visible = false;

    this.markerLayer.add(this.voidRingInstanced, this.voidDotInstanced, this.clearedInstanced);

    // Invisible hit plane spanning exact grid bounds for reliable raycasting
    this.hitPlane = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(gridSpan, gridSpan)),
      trackMat(new THREE.MeshBasicMaterial({ visible: false })),
    );
    this.hitPlane.rotation.x = -Math.PI / 2;
    this.hitPlane.position.y = 0.04;
    this.hitPlane.userData = { side, isBoardPlane: true };
    this.group.add(this.hitPlane);

    this.group.add(
      this.markerLayer,
      this.resonatorLayer,
      this.hologramLayer,
      this.scanLayer,
      this.previewLayer,
      this.tempShatterLayer,
    );

    // Kinetic vertical-laser targeting reticles
    this.targetReticle = new LaserReticle(this.group, this.opponentAccentHex);
    this.ghostReticle = new LaserReticle(this.group, this.opponentAccentHex, { ghost: true });

    // Cloak plane for Quick Battle privacy
    this.cloakMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: this.accentColor.clone().multiplyScalar(0.38),
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.cloakMesh = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(gridSpan - 0.05, gridSpan - 0.05)),
      this.cloakMat,
    );
    this.cloakMesh.rotation.x = -Math.PI / 2;
    this.cloakMesh.position.y = 0.08;
    this.cloakMesh.visible = false;
    this.group.add(this.cloakMesh);
  }

  setCloaked(cloaked: boolean): void {
    this.cloakMesh.visible = cloaked;
  }

  setActiveEmphasis(active: boolean): void {
    this.activeTurnBoost = active ? 1 : 0;
  }

  setAccentColor(hex: number, opponentHex?: number): void {
    this.accentHex = hex;
    if (opponentHex !== undefined) {
      this.opponentAccentHex = opponentHex;
    }
    this.accentColor.setHex(hex);
    (this.rimTubeMat.uniforms.uColor!.value as THREE.Color).copy(this.accentColor);
    (this.strutTubeMat.uniforms.uColor!.value as THREE.Color).copy(this.accentColor);
    this.tileGrid.setAccentColor(hex, this.opponentAccentHex);

    const white = new THREE.Color(0xffffff);
    this.colRulerMat.color.copy(this.accentColor).lerp(white, 0.56);
    this.rowRulerMat.color.copy(this.accentColor).lerp(white, 0.56);
    this.cloakMat.color.copy(this.accentColor).multiplyScalar(0.38);
    this.targetReticle.setColor(this.opponentAccentHex);
    this.ghostReticle.setColor(this.opponentAccentHex);

    // Recolor active enemy shattered holograms immediately (self shattered stays damage-crimson)
    if (this.side === 'enemy') {
      for (const holo of this.holograms.values()) {
        holo.setColor(hex);
      }
      for (const prebuilt of this.prebuiltHolograms.values()) {
        prebuilt.setColor(hex);
      }
    }
  }

  /** Smoothly position and show/hide the board (0 drops & shrinks cleanly out of sight). */
  setLayoutTarget(pos: THREE.Vector3, shown = 1, instant = false): void {
    this.goalPos.copy(pos);
    this.showGoal = shown;
    if (instant) {
      this.shown = shown;
      this.group.visible = shown > 0.02;
      this.group.scale.setScalar(0.62 + 0.38 * shown);
      this.group.position.set(pos.x, pos.y - (1 - shown) * 6.5, pos.z);
    }
  }

  isInteractable(): boolean {
    return this.group.visible && this.shown > 0.85;
  }

  getShown(): number {
    return this.shown;
  }

  worldPointForCell(row: number, col: number, yOffset = 0.05): THREE.Vector3 {
    const local = tileLocalPosition(row, col);
    local.y = this.tileGrid.heightAt(row, col) + yOffset;
    return this.group.localToWorld(local);
  }

  getResonatorWorldPosition(
    spec: { row: number; col: number; size: number; orientation: Orientation },
    out: THREE.Vector3,
    yOffset = 0,
  ): THREE.Vector3 {
    this.group.updateMatrixWorld();
    const center = resonatorCenterLocal(spec.row, spec.col, spec.size, spec.orientation);
    out.set(center.x, yOffset, center.z);
    return this.group.localToWorld(out);
  }

  seedResonatorPose(id: string, worldPos: THREE.Vector3, yaw: number): void {
    const entry = this.resonators.get(id);
    if (!entry) return;
    this.group.updateMatrixWorld();
    this.scratchPos.copy(worldPos);
    this.group.worldToLocal(this.scratchPos);
    entry.handle.group.position.copy(this.scratchPos);
    entry.handle.currentYaw = yaw;
    entry.handle.pivot.rotation.y = yaw;
  }

  localToGrid(localPoint: THREE.Vector3): GridCoord | null {
    const halfSpan = (BOARD_SIZE * TILE_STEP) / 2;
    const col = Math.floor((localPoint.x + halfSpan) / TILE_STEP);
    const row = Math.floor((localPoint.z + halfSpan) / TILE_STEP);
    if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return null;
    return { row, col };
  }

  private averageTileHeightForCells(cells: readonly GridCoord[]): number {
    const len = cells.length;
    if (len === 0) return 0;
    let sum = 0;
    for (let i = 0; i < len; i += 1) {
      const c = cells[i]!;
      sum += this.tileGrid.heightAt(c.row, c.col);
    }
    return sum / len;
  }

  private averageTileHeight(r: PlacedResonator): number {
    return this.averageTileHeightForCells(getResonatorCells(r));
  }

  /** Pre-builds a shattered resonator's EdgesGeometry hologram ahead of beam impact. */
  prepareHologram(resonator: PlacedResonator, colorHex: number): void {
    const key = hologramPlacementKey(resonator);
    if (this.holograms.has(key) || this.prebuiltHolograms.has(key)) return;
    const holo = createShatteredHologram(resonator, colorHex);
    this.prebuiltHolograms.set(key, {
      data: { ...resonator },
      cells: getResonatorCells(resonator),
      ...holo,
    });
  }

  /** Temporarily materializes a 3D resonator (e.g., on enemy board right before shattering it). */
  materializeTempResonator(resonator: PlacedResonator, colorMode: 'cyan' | 'magenta'): AnimatedResonatorHandle {
    const handle = createResonatorMesh(`temp-${resonator.id}`, resonator.type, resonator.size, colorMode);
    const center = resonatorCenterLocal(resonator.row, resonator.col, resonator.size, resonator.orientation);
    const yaw = orientationToYaw(resonator.orientation);
    handle.group.position.copy(center);
    handle.targetPosition.copy(center);
    handle.currentYaw = yaw;
    handle.targetYaw = yaw;
    handle.pivot.rotation.y = yaw;
    handle.baseY = this.averageTileHeight(resonator);
    handle.group.position.y = handle.baseY;
    this.tempShatterLayer.add(handle.group);
    return handle;
  }

  syncResonators(
    list: PlacedResonator[],
    shatteredIds: Set<string>,
    colorMode: 'cyan' | 'magenta',
    instant = false,
    shots?: Record<string, ShotMark>,
  ): void {
    const keep = new Set<string>();
    this.occupiedCells.clear();

    for (const r of list) {
      if (shatteredIds.has(r.id)) continue;
      keep.add(r.id);
      const cells = getResonatorCells(r);
      let hitCount = 0;
      for (const c of cells) {
        const key = coordKey(c.row, c.col);
        this.occupiedCells.add(key);
        if (shots && shots[key] === 'hit') hitCount += 1;
      }

      let entry = this.resonators.get(r.id);
      const center = resonatorCenterLocal(r.row, r.col, r.size, r.orientation);
      const yaw = orientationToYaw(r.orientation);
      if (!entry) {
        const handle = createResonatorMesh(r.id, r.type, r.size, colorMode);
        handle.group.position.copy(center);
        handle.targetPosition.copy(center);
        handle.currentYaw = yaw;
        handle.targetYaw = yaw;
        handle.pivot.rotation.y = yaw;
        handle.setDamage(hitCount / r.size);
        if (!instant) handle.triggerPlaceBounce();
        this.resonatorLayer.add(handle.group);
        entry = { data: { ...r }, cells, handle };
        this.resonators.set(r.id, entry);
      } else {
        const rotated = Math.abs(entry.handle.targetYaw - yaw) > 0.01;
        const moved = entry.handle.targetPosition.distanceToSquared(center) > 0.01;
        entry.data = { ...r };
        entry.cells = cells;
        entry.handle.setMode(colorMode);
        entry.handle.setDamage(hitCount / r.size);
        entry.handle.targetPosition.copy(center);
        entry.handle.targetYaw = yaw;
        if (instant) {
          entry.handle.group.position.copy(center);
          entry.handle.currentYaw = yaw;
          entry.handle.pivot.rotation.y = yaw;
        } else if (rotated) {
          entry.handle.triggerRotateFlash();
        } else if (moved) {
          entry.handle.triggerPlaceBounce();
        }
      }
    }

    for (const [id, entry] of this.resonators.entries()) {
      if (!keep.has(id)) {
        this.resonatorLayer.remove(entry.handle.group);
        entry.handle.dispose();
        this.resonators.delete(id);
      }
    }
  }

  triggerResonatorReject(id: string): void {
    this.resonators.get(id)?.handle.triggerRejectShake();
  }

  syncShatteredHolograms(shattered: PlacedResonator[], colorHex: number): void {
    const keep = new Set<string>();
    const sunkKeys = new Set<string>();

    for (const r of shattered) {
      const key = hologramPlacementKey(r);
      keep.add(key);
      const cells = getResonatorCells(r);
      for (const c of cells) {
        sunkKeys.add(coordKey(c.row, c.col));
      }
      if (!this.holograms.has(key)) {
        const prebuilt = this.prebuiltHolograms.get(key);
        if (prebuilt) {
          this.prebuiltHolograms.delete(key);
          this.hologramLayer.add(prebuilt.group);
          this.holograms.set(key, prebuilt);
        } else {
          const holo = createShatteredHologram(r, colorHex);
          this.hologramLayer.add(holo.group);
          this.holograms.set(key, { data: { ...r }, cells, ...holo });
        }
      }
    }

    // Discard unused prebuilt holograms when board resets (e.g., new match or lobby showcase)
    if (shattered.length === 0 && this.prebuiltHolograms.size > 0) {
      for (const prebuilt of this.prebuiltHolograms.values()) prebuilt.dispose();
      this.prebuiltHolograms.clear();
    }

    for (const [key, holo] of this.holograms.entries()) {
      if (!keep.has(key)) {
        this.hologramLayer.remove(holo.group);
        holo.dispose();
        this.holograms.delete(key);
      }
    }

    // Mark tiles belonging to shattered resonators so they glow magenta-pink and drop lingering embers
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const cell = this.tileGrid.cells[row]![col]!;
        const isSunk = sunkKeys.has(coordKey(row, col));
        if (cell.sunk !== isSunk) {
          cell.sunk = isSunk;
          if (isSunk) {
            this.clearCellMarker(cell);
            cell.targetY = 0;
          } else if (cell.mark === 'hit') {
            cell.targetY = -0.05;
            this.createHitEmber(cell);
          }
        }
      }
    }
  }

  syncShots(shots: Record<string, ShotMark>, immediate = false): void {
    let changed = false;
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const cell = this.tileGrid.cells[row]![col]!;
        const nextMark = shots[coordKey(row, col)] ?? null;
        if (cell.mark !== nextMark) {
          this.setTileMark(cell, nextMark, immediate);
          changed = true;
          continue;
        }
        if (nextMark === 'hit') {
          if (!cell.sunk) {
            cell.targetY = -0.05;
            if (!cell.markerGroup) {
              this.createHitEmber(cell);
            } else {
              this.syncHitEmberLift(cell);
            }
          } else if (cell.markerGroup) {
            this.clearCellMarker(cell);
            cell.targetY = 0;
          }
        }
        if (immediate) {
          cell.offsetY = cell.targetY;
          cell.velocityY = 0;
        }
      }
    }
    if (changed || immediate) {
      this.syncInstancedMarkers();
    }
  }

  /** Clears residual tile ripples/flashes and unused prebuilt holograms when swapping players. */
  resetTransientFx(): void {
    this.tileGrid.resetTransientFx();
    if (this.prebuiltHolograms.size > 0) {
      for (const prebuilt of this.prebuiltHolograms.values()) prebuilt.dispose();
      this.prebuiltHolograms.clear();
    }
    for (const ember of this.embers.values()) {
      const cell = this.tileGrid.cells[ember.row]?.[ember.col];
      if (!cell || !cell.markerGroup) continue;
      const lift = (cell.markerGroup.userData.lift as number | undefined) ?? 0.025;
      cell.markerGroup.position.y = cell.offsetY + lift;
    }
    this.syncInstancedMarkers();
  }

  private clearCellMarker(cell: TileCellState): void {
    this.embers.delete(cell.index);
    if (!cell.markerGroup) return;
    this.markerLayer.remove(cell.markerGroup);
    cell.markerGroup = null;
  }

  private syncInstancedMarkers(): void {
    const m = this.scratchMarkerMat;
    const e = m.elements;
    m.identity();
    let missCount = 0;
    let clearedCount = 0;

    for (let row = 0; row < BOARD_SIZE; row += 1) {
      const rowCells = this.tileGrid.cells[row]!;
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const cell = rowCells[col]!;
        if (cell.mark === 'miss') {
          e[12] = cell.baseX;
          e[13] = cell.offsetY + cell.waveY + 0.014;
          e[14] = cell.baseZ;
          this.voidRingInstanced.setMatrixAt(missCount, m);
          this.voidDotInstanced.setMatrixAt(missCount, m);
          missCount += 1;
        } else if (cell.mark === 'cleared') {
          e[12] = cell.baseX;
          e[13] = cell.offsetY + cell.waveY + 0.014;
          e[14] = cell.baseZ;
          this.clearedInstanced.setMatrixAt(clearedCount, m);
          clearedCount += 1;
        }
      }
    }

    this.voidRingInstanced.count = missCount;
    this.voidDotInstanced.count = missCount;
    this.clearedInstanced.count = clearedCount;
    this.voidRingInstanced.visible = missCount > 0;
    this.voidDotInstanced.visible = missCount > 0;
    this.clearedInstanced.visible = clearedCount > 0;

    if (missCount > 0) {
      this.voidRingInstanced.instanceMatrix.needsUpdate = true;
      this.voidDotInstanced.instanceMatrix.needsUpdate = true;
    }
    if (clearedCount > 0) {
      this.clearedInstanced.instanceMatrix.needsUpdate = true;
    }
  }

  private getHitEmberLift(row: number, col: number): number {
    return this.occupiedCells.has(coordKey(row, col)) ? 0.54 : 0.025;
  }

  private createHitEmber(cell: TileCellState): void {
    this.clearCellMarker(cell);
    const g = new THREE.Group();
    const lift = this.getHitEmberLift(cell.row, cell.col);
    g.position.set(cell.baseX, cell.offsetY + cell.waveY + lift, cell.baseZ);
    g.userData = { lift };

    const flame = new THREE.Mesh(this.emberFlameGeo, this.emberFlameMat);
    const core = new THREE.Mesh(this.emberCoreGeo, this.emberCoreMat);
    core.position.y = 0.12;
    g.add(flame, core);
    this.markerLayer.add(g);
    cell.markerGroup = g;
    this.embers.set(cell.index, {
      group: g,
      flame,
      core,
      row: cell.row,
      col: cell.col,
      seed: Math.random() * 10,
    });
  }

  private syncHitEmberLift(cell: TileCellState): void {
    if (!cell.markerGroup) return;
    const lift = this.getHitEmberLift(cell.row, cell.col);
    cell.markerGroup.userData.lift = lift;
    cell.markerGroup.position.y = cell.offsetY + cell.waveY + lift;
  }

  private setTileMark(cell: TileCellState, mark: ShotMark | null, immediate: boolean): void {
    this.clearCellMarker(cell);
    cell.mark = mark;

    if (mark === 'miss') {
      cell.targetY = -0.34;
      if (immediate) {
        cell.offsetY = -0.34;
        cell.velocityY = 0;
      } else {
        cell.velocityY -= 4.8;
      }
    } else if (mark === 'cleared') {
      cell.targetY = -0.18;
      if (immediate) {
        cell.offsetY = -0.18;
        cell.velocityY = 0;
      } else {
        cell.velocityY -= 2.8;
      }
    } else if (mark === 'hit') {
      cell.targetY = cell.sunk ? 0 : -0.05;
      if (immediate) {
        cell.offsetY = cell.targetY;
        cell.velocityY = 0;
      } else {
        cell.velocityY -= 6.5;
      }

      if (!cell.sunk) {
        this.createHitEmber(cell);
      }
    } else {
      cell.targetY = 0;
      if (immediate) {
        cell.offsetY = 0;
        cell.velocityY = 0;
      }
    }
  }

  syncScans(scans: EchoScanEntry[]): void {
    const keep = new Set<string>();
    for (const scan of scans) {
      const key = coordKey(scan.row, scan.col);
      keep.add(key);
      const existing = this.scanOverlays.get(key);
      if (existing && existing.label === scan.label) continue;
      if (existing) {
        this.scanLayer.remove(existing.group);
        existing.dispose();
      }
      const group = new THREE.Group();
      const topLeft = tileLocalPosition(scan.row, scan.col);
      group.position.set(topLeft.x + TILE_STEP / 2, 0.05, topLeft.z + TILE_STEP / 2);

      const accent = scan.count === 0 ? 0x4da0c0 : scan.count === 1 ? this.opponentAccentHex : 0xffd644;
      const border = createCornerBracketReticle(TILE_STEP * 2 - 0.12, accent);
      group.add(border.group);

      const badgeLabel = scan.label;
      const texture = acquireScanBadgeTexture(badgeLabel, this.anisotropy);
      const badgeGeo = new THREE.PlaneGeometry(0.68, 0.68);
      const badgeMat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
      });
      const badge = new THREE.Mesh(badgeGeo, badgeMat);
      badge.rotation.x = -Math.PI / 2.9;
      badge.position.y = 0.24;
      group.add(badge);

      this.scanLayer.add(group);
      this.scanOverlays.set(key, {
        key,
        label: badgeLabel,
        group,
        dispose() {
          border.dispose();
          badgeGeo.dispose();
          badgeMat.dispose();
          releaseScanBadgeTexture(badgeLabel);
        },
      });
    }

    for (const [key, overlay] of this.scanOverlays.entries()) {
      if (!keep.has(key)) {
        this.scanLayer.remove(overlay.group);
        overlay.dispose();
        this.scanOverlays.delete(key);
      }
    }
  }

  clearHighlights(): void {
    this.tileGrid.clearHighlights();
    this.targetReticle.hide();
  }

  setTargetHover(coord: GridCoord | null, tool: TargetTool): void {
    this.clearHighlights();
    if (!coord) return;

    if (tool === 'scan') {
      const ar = Math.max(0, Math.min(BOARD_SIZE - 2, coord.row));
      const ac = Math.max(0, Math.min(BOARD_SIZE - 2, coord.col));
      for (let dr = 0; dr < 2; dr += 1) {
        for (let dc = 0; dc < 2; dc += 1) {
          this.tileGrid.cells[ar + dr]![ac + dc]!.highlight = 'scan';
        }
      }
      const tl = tileLocalPosition(ar, ac);
      this.scratchPos.set(tl.x + TILE_STEP / 2, 0.06, tl.z + TILE_STEP / 2);
      this.targetReticle.setColor(0x7dfff0);
      this.targetReticle.show(this.scratchPos, { size: 2, blocked: false });
      return;
    }

    const centerCell = this.tileGrid.getCell(coord.row, coord.col);
    if (!centerCell) return;

    const blocked = centerCell.mark !== null;
    const pos = tileLocalPosition(coord.row, coord.col);
    this.scratchPos.set(pos.x, this.tileGrid.heightAt(coord.row, coord.col) + 0.06, pos.z);
    this.targetReticle.setColor(tool === 'ricochet' ? 0xff8a3d : this.opponentAccentHex);
    this.targetReticle.show(this.scratchPos, { size: 1, blocked });

    if (blocked) return;
    centerCell.highlight = 'hover';

    if (tool === 'ricochet') {
      for (const [dr, dc] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        const neighbor = this.tileGrid.getCell(coord.row + dr, coord.col + dc);
        if (neighbor && neighbor.mark === null) {
          neighbor.highlight = 'ricochet';
        }
      }
    }
  }

  setPlacementPreview(
    spec: { type: ResonatorType; size: number; row: number; col: number; orientation: Orientation; valid: boolean } | null,
    didRotate = false,
    hideMesh = false,
  ): void {
    this.clearHighlights();
    if (!spec) {
      if (this.previewHandle) {
        this.previewLayer.remove(this.previewHandle.group);
        this.previewHandle.dispose();
        this.previewHandle = null;
      }
      this.lastPreviewKey = '';
      return;
    }

    const previewKey = `${spec.type}:${spec.row}:${spec.col}:${spec.orientation}`;
    const changed = previewKey !== this.lastPreviewKey;
    this.lastPreviewKey = previewKey;

    const cells = getResonatorCells(spec);
    for (const c of cells) {
      const tile = this.tileGrid.getCell(c.row, c.col);
      if (!tile) continue;
      tile.highlight = spec.valid ? 'valid' : 'invalid';
      if (changed) {
        tile.velocityY = Math.max(tile.velocityY, spec.valid ? 4.2 : 2.1);
      }
    }

    if (hideMesh) {
      if (this.previewHandle) {
        this.previewLayer.remove(this.previewHandle.group);
        this.previewHandle.dispose();
        this.previewHandle = null;
      }
      return;
    }

    const mode = spec.valid ? 'valid' : 'invalid';
    const center = resonatorCenterLocal(spec.row, spec.col, spec.size, spec.orientation);
    center.y = 0.24;
    const yaw = orientationToYaw(spec.orientation);

    if (!this.previewHandle || this.previewHandle.type !== spec.type) {
      if (this.previewHandle) {
        this.previewLayer.remove(this.previewHandle.group);
        this.previewHandle.dispose();
      }
      this.previewHandle = createResonatorMesh('preview', spec.type, spec.size, mode);
      this.previewHandle.group.position.copy(center);
      this.previewHandle.targetPosition.copy(center);
      this.previewHandle.currentYaw = yaw;
      this.previewHandle.targetYaw = yaw;
      this.previewHandle.pivot.rotation.y = yaw;
      this.previewLayer.add(this.previewHandle.group);
    } else {
      this.previewHandle.setMode(mode);
      this.previewHandle.targetPosition.copy(center);
      this.previewHandle.targetYaw = yaw;
      if (didRotate) {
        this.previewHandle.triggerRotateFlash();
      }
    }
  }

  setGhostCursor(coord: GridCoord | null, size = 1): void {
    this.ghostCoord = coord;
    if (!coord) {
      this.ghostReticle.hide();
      return;
    }
    const pos = tileLocalPosition(coord.row, coord.col);
    if (size === 2) {
      this.scratchPos.set(pos.x + TILE_STEP / 2, 0.08, pos.z + TILE_STEP / 2);
    } else {
      this.scratchPos.set(pos.x, this.tileGrid.heightAt(coord.row, coord.col) + 0.08, pos.z);
    }
    this.ghostReticle.show(this.scratchPos, { size });
  }

  applyWaveImpulse(originRow: number, originCol: number, strength: number, radius: number, colorHex: number): void {
    this.tileGrid.applyWaveImpulse(originRow, originCol, strength, radius, colorHex);
  }

  bounceCell(row: number, col: number, velocity = 3.2, colorHex?: number): void {
    this.tileGrid.bounceCell(row, col, velocity, colorHex);
  }

  update(time: number, dt: number, realDt: number, reducedMotion: boolean): void {
    // Smooth layout & show/hide transition (keeps hidden boards cleanly offscreen)
    const layoutK = 1 - Math.exp(-realDt * 6.5);
    this.shown += (this.showGoal - this.shown) * layoutK;
    this.group.visible = this.shown > 0.02;
    if (!this.group.visible) return;

    this.group.position.x = THREE.MathUtils.lerp(this.group.position.x, this.goalPos.x, layoutK);
    this.group.position.z = THREE.MathUtils.lerp(this.group.position.z, this.goalPos.z, layoutK);
    this.group.position.y = this.goalPos.y - (1 - this.shown) * 6.5;
    this.group.scale.setScalar(0.62 + 0.38 * this.shown);

    const ghostRow = this.ghostReticle.isActive() && this.ghostCoord ? this.ghostCoord.row : -1;
    const ghostCol = this.ghostReticle.isActive() && this.ghostCoord ? this.ghostCoord.col : -1;
    const moved = this.tileGrid.update(time, dt, reducedMotion, this.activeTurnBoost, ghostRow, ghostCol);
    if (moved && (this.voidRingInstanced.visible || this.clearedInstanced.visible)) {
      this.syncInstancedMarkers();
    }

    for (const entry of this.resonators.values()) {
      entry.handle.baseY = this.averageTileHeightForCells(entry.cells);
      entry.handle.update(time, dt);
    }
    this.previewHandle?.update(time, dt);

    for (const holo of this.holograms.values()) {
      holo.update(time, this.averageTileHeightForCells(holo.cells));
    }

    // Animate flickering hit embers
    if (!reducedMotion) {
      for (const e of this.embers.values()) {
        const f = 0.78 + 0.24 * Math.sin(time * 19 + e.seed) + Math.cos(time * 31 + e.seed) * 0.1;
        e.flame.scale.set(f, 0.82 + 0.36 * Math.sin(time * 11 + e.seed), f);
        e.core.rotation.y = time * 3.4 + e.seed;
      }
    }

    this.targetReticle.update(time, realDt, reducedMotion);
    this.ghostReticle.update(time, realDt, reducedMotion);

    if (this.cloakMesh.visible) {
      (this.cloakMesh.material as THREE.MeshBasicMaterial).opacity = 0.1 + Math.sin(time * 3.1) * 0.035;
    }

    // Steady, non-pulsing luminance-balanced perimeter neon glow (smoothly dims slightly on inactive turn)
    this.activeTurnCurrent += (this.activeTurnBoost - this.activeTurnCurrent) * (1 - Math.exp(-realDt * 7.5));
    const baseRail = this.side === 'self' ? 1.28 : 2.35;
    const activeRailBoost = this.side === 'self' ? 0.24 : 0.52;
    const railIntensity = baseRail + this.activeTurnCurrent * activeRailBoost;
    this.rimTubeMat.uniforms.uIntensity!.value = railIntensity;
    this.strutTubeMat.uniforms.uIntensity!.value = railIntensity;
  }

  dispose(): void {
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        this.clearCellMarker(this.tileGrid.cells[row]![col]!);
      }
    }
    for (const entry of this.resonators.values()) entry.handle.dispose();
    this.resonators.clear();
    for (const holo of this.holograms.values()) holo.dispose();
    this.holograms.clear();
    for (const holo of this.prebuiltHolograms.values()) holo.dispose();
    this.prebuiltHolograms.clear();
    for (const scan of this.scanOverlays.values()) scan.dispose();
    this.scanOverlays.clear();
    this.previewHandle?.dispose();
    this.targetReticle.dispose();
    this.ghostReticle.dispose();
    this.voidRingInstanced.dispose();
    this.voidDotInstanced.dispose();
    this.clearedInstanced.dispose();
    this.tileGrid.dispose();
    for (const fn of this.extraDisposers) fn();
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    for (const t of this.ownedTextures) t.dispose();
  }
}
