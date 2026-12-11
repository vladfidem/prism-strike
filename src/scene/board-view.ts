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

export type BoardSide = 'self' | 'enemy';
export type TargetTool = 'fire' | 'scan' | 'ricochet';

interface PendingRipple {
  delay: number;
  impulse: number;
  flash: number;
  color: THREE.Color;
}

interface TileCell {
  row: number;
  col: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  baseEmissive: THREE.Color;
  mark: ShotMark | null;
  offsetY: number;
  velocityY: number;
  targetY: number;
  flash: number;
  flashColor: THREE.Color;
  highlight: 'none' | 'hover' | 'valid' | 'invalid' | 'scan' | 'ricochet' | 'ghost';
  markerGroup: THREE.Group | null;
  pendingRipples: PendingRipple[];
}

interface ScanOverlayHandle {
  key: string;
  label: string;
  group: THREE.Group;
  texture: THREE.CanvasTexture;
  dispose: () => void;
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
const NUMBERS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

const COLOR_CYAN = new THREE.Color(0x2ef2ff);
const COLOR_MAGENTA = new THREE.Color(0xff2d8d);
const COLOR_GOLD = new THREE.Color(0xffd644);
const COLOR_INVALID = new THREE.Color(0xff385c);
const COLOR_VALID = new THREE.Color(0x36fff0);
const COLOR_VOID_RING = 0x4b7ea6;
const COLOR_CLEARED_MARK = 0x3b4d70;

function createBeveledTileGeometry(): THREE.ExtrudeGeometry {
  const half = 0.4;
  const r = 0.062;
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
    bevelThickness: 0.048,
    bevelSize: 0.042,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -0.1, 0);
  return geo;
}

function createRulerTexture(labels: string[], horizontal: boolean, colorCss: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const stepPx = 96;
  canvas.width = horizontal ? stepPx * 10 : 72;
  canvas.height = horizontal ? 64 : stepPx * 10;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = '700 30px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = colorCss;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  labels.forEach((label, i) => {
    if (horizontal) {
      ctx.fillText(label, i * stepPx + stepPx / 2, canvas.height / 2);
    } else {
      ctx.fillText(label, canvas.width / 2, i * stepPx + stepPx / 2);
    }
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createCaptionTexture(text: string, colorCss: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 84;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = '700 32px "Exo 2", system-ui, sans-serif';
  ctx.fillStyle = colorCss;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createScanBadgeTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  const isZero = label === '0';
  const accent = isZero ? '#58a8c7' : label === '1' ? '#2ef2ff' : '#ffd644';

  ctx.fillStyle = isZero ? 'rgba(11, 24, 42, 0.72)' : 'rgba(16, 26, 48, 0.86)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(46, 20);
  ctx.lineTo(210, 20);
  ctx.lineTo(236, 46);
  ctx.lineTo(236, 210);
  ctx.lineTo(210, 236);
  ctx.lineTo(46, 236);
  ctx.lineTo(20, 210);
  ctx.lineTo(20, 46);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.font = '700 108px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 134);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCornerBracketReticle(span: number, colorHex: number): THREE.Group {
  const group = new THREE.Group();
  const half = span / 2;
  const arm = Math.min(0.28, span * 0.24);
  const thick = 0.048;
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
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
  return group;
}

export function tileLocalPosition(row: number, col: number): THREE.Vector3 {
  const halfGrid = 4.5 * TILE_STEP;
  return new THREE.Vector3(col * TILE_STEP - halfGrid, 0, row * TILE_STEP - halfGrid);
}

export class BoardView {
  readonly group = new THREE.Group();
  readonly side: BoardSide;
  readonly tileMeshes: THREE.Mesh[] = [];
  readonly hitPlane: THREE.Mesh;

  private readonly accent: THREE.Color;
  private readonly accentHex: number;
  private readonly tileGeo: THREE.ExtrudeGeometry;
  private readonly tiles: TileCell[][] = [];
  private readonly voidRingGeo: THREE.RingGeometry;
  private readonly voidInnerGeo: THREE.RingGeometry;
  private readonly clearedGeo: THREE.RingGeometry;
  private readonly hitRingGeo: THREE.RingGeometry;
  private readonly hitCoreGeo: THREE.OctahedronGeometry;

  private readonly resonatorLayer = new THREE.Group();
  private readonly hologramLayer = new THREE.Group();
  private readonly scanLayer = new THREE.Group();
  private readonly markerLayer = new THREE.Group();
  private readonly previewLayer = new THREE.Group();

  private readonly resonators = new Map<string, AnimatedResonatorHandle>();
  private readonly holograms = new Map<
    string,
    { group: THREE.Group; update: (time: number) => void; dispose: () => void }
  >();
  private readonly scanOverlays = new Map<string, ScanOverlayHandle>();

  private previewHandle: AnimatedResonatorHandle | null = null;
  private lastPreviewKey = '';

  private readonly hoverReticle: THREE.Group;
  private readonly scanReticle: THREE.Group;
  private readonly ghostReticle: THREE.Group;
  private readonly ghostTargetPos = new THREE.Vector3();
  private ghostVisible = false;
  private ghostCoord: GridCoord | null = null;

  private readonly cloakMesh: THREE.Mesh;
  private readonly rimMat: THREE.MeshBasicMaterial;
  private readonly captionMat: THREE.MeshBasicMaterial;
  private readonly disposedTextures: THREE.Texture[] = [];

  private activeTurnBoost = 0;

  constructor(side: BoardSide, caption: string) {
    this.side = side;
    this.accentHex = side === 'self' ? 0x2ef2ff : 0xff2d8d;
    this.accent = new THREE.Color(this.accentHex);

    const gridSpan = BOARD_SIZE * TILE_STEP;
    const frameSpan = gridSpan + 1.54;

    // Floating obsidian anodized chassis slab
    const baseGeo = new THREE.BoxGeometry(frameSpan, 0.46, frameSpan);
    const baseMat = new THREE.MeshStandardMaterial({
      color: side === 'self' ? 0x091225 : 0x180e26,
      metalness: 0.82,
      roughness: 0.34,
    });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = -0.36;
    this.group.add(base);

    // Subtle luminous recessed seam backdrop under tile gaps
    const grooveMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(gridSpan + 0.08, gridSpan + 0.08),
      new THREE.MeshBasicMaterial({
        color: side === 'self' ? 0x13425c : 0x56163c,
        transparent: true,
        opacity: 0.55,
      }),
    );
    grooveMesh.rotation.x = -Math.PI / 2;
    grooveMesh.position.y = -0.115;
    this.group.add(grooveMesh);

    // Subtle recessed lower hover ring plate
    const underGeo = new THREE.BoxGeometry(frameSpan - 0.9, 0.14, frameSpan - 0.9);
    const underMat = new THREE.MeshStandardMaterial({
      color: 0x050812,
      metalness: 0.6,
      roughness: 0.6,
    });
    const under = new THREE.Mesh(underGeo, underMat);
    under.position.y = -0.66;
    this.group.add(under);

    // Crisp luminous perimeter neon rim
    const rimEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(frameSpan + 0.04, 0.08, frameSpan + 0.04));
    this.rimMat = new THREE.MeshBasicMaterial({
      color: this.accentHex,
      transparent: true,
      opacity: 0.72,
    });
    const rim = new THREE.LineSegments(
      rimEdges,
      new THREE.LineBasicMaterial({ color: this.accentHex, transparent: true, opacity: 0.82 }),
    );
    rim.position.y = -0.11;
    this.group.add(rim);

    // Glowing corner edge accents on deck top
    const frameCorners = createCornerBracketReticle(frameSpan + 0.24, this.accentHex);
    frameCorners.scale.set(1, 1, 1);
    frameCorners.position.y = -0.09;
    this.group.add(frameCorners);

    // Coordinate rulers elevated slightly on frame lip so row 0 beveled tiles never clip A-J
    const rulerCss = side === 'self' ? 'rgba(148, 244, 255, 0.9)' : 'rgba(255, 160, 210, 0.9)';
    const colTex = createRulerTexture(LETTERS, true, rulerCss);
    const rowTex = createRulerTexture(NUMBERS, false, rulerCss);
    this.disposedTextures.push(colTex, rowTex);

    const colStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(gridSpan, 0.56),
      new THREE.MeshBasicMaterial({ map: colTex, transparent: true, depthWrite: false }),
    );
    colStrip.rotation.x = -Math.PI / 2;
    colStrip.position.set(0, 0.09, -gridSpan / 2 - 0.44);
    this.group.add(colStrip);

    const rowStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(0.52, gridSpan),
      new THREE.MeshBasicMaterial({ map: rowTex, transparent: true, depthWrite: false }),
    );
    rowStrip.rotation.x = -Math.PI / 2;
    rowStrip.position.set(-gridSpan / 2 - 0.44, 0.09, 0);
    this.group.add(rowStrip);

    // Front deck caption strip
    const captionTex = createCaptionTexture(caption, side === 'self' ? 'rgba(116, 246, 255, 0.92)' : 'rgba(255, 118, 188, 0.92)');
    this.captionMat = new THREE.MeshBasicMaterial({ map: captionTex, transparent: true, depthWrite: false });
    const captionMesh = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 0.68), this.captionMat);
    captionMesh.rotation.x = -Math.PI / 2;
    captionMesh.position.set(0, 0.02, gridSpan / 2 + 1.12);
    this.group.add(captionMesh);

    // Shared geometries for tiles & socket markers
    this.tileGeo = createBeveledTileGeometry();
    this.voidRingGeo = new THREE.RingGeometry(0.21, 0.29, 24);
    this.voidRingGeo.rotateX(-Math.PI / 2);
    this.voidInnerGeo = new THREE.RingGeometry(0.06, 0.095, 16);
    this.voidInnerGeo.rotateX(-Math.PI / 2);
    this.clearedGeo = new THREE.RingGeometry(0.08, 0.135, 4);
    this.clearedGeo.rotateX(-Math.PI / 2);
    this.hitRingGeo = new THREE.RingGeometry(0.24, 0.35, 6);
    this.hitRingGeo.rotateX(-Math.PI / 2);
    this.hitCoreGeo = new THREE.OctahedronGeometry(0.14, 0);

    // 100 individual beveled 3D tiles
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      const rowCells: TileCell[] = [];
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const checker = (row + col) % 2 === 0;
        const baseColor = new THREE.Color(
          side === 'self' ? (checker ? 0x11203d : 0x0d1932) : checker ? 0x26173d : 0x1e1231,
        );
        const baseEmissive = new THREE.Color(side === 'self' ? 0x072436 : 0x3b0f2c);

        const mat = new THREE.MeshStandardMaterial({
          color: baseColor.clone(),
          metalness: 0.68,
          roughness: 0.28,
          emissive: baseEmissive.clone(),
          emissiveIntensity: 0.62,
        });
        const mesh = new THREE.Mesh(this.tileGeo, mat);
        const pos = tileLocalPosition(row, col);
        mesh.position.copy(pos);
        mesh.userData = { side, row, col };
        this.group.add(mesh);
        this.tileMeshes.push(mesh);

        rowCells.push({
          row,
          col,
          mesh,
          mat,
          baseColor,
          baseEmissive,
          mark: null,
          offsetY: 0,
          velocityY: 0,
          targetY: 0,
          flash: 0,
          flashColor: new THREE.Color(this.accentHex),
          highlight: 'none',
          markerGroup: null,
          pendingRipples: [],
        });
      }
      this.tiles.push(rowCells);
    }

    // Invisible plane spanning exact grid bounds for reliable smooth drag raycasting
    this.hitPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(gridSpan, gridSpan),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.hitPlane.rotation.x = -Math.PI / 2;
    this.hitPlane.position.y = 0.16;
    this.hitPlane.userData = { side, isBoardPlane: true };
    this.group.add(this.hitPlane);

    // Sub-layers
    this.group.add(this.markerLayer, this.resonatorLayer, this.hologramLayer, this.scanLayer, this.previewLayer);

    // Laser lock reticle (single tile)
    this.hoverReticle = createCornerBracketReticle(0.96, 0xffd644);
    const crossRing = new THREE.Mesh(
      new THREE.RingGeometry(0.18, 0.22, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    crossRing.rotation.x = -Math.PI / 2;
    this.hoverReticle.add(crossRing);
    this.hoverReticle.visible = false;
    this.group.add(this.hoverReticle);

    // Echo scan 2×2 reticle
    this.scanReticle = createCornerBracketReticle(TILE_STEP * 2 - 0.04, 0xffd644);
    const scanFill = new THREE.Mesh(
      new THREE.PlaneGeometry(TILE_STEP * 2 - 0.1, TILE_STEP * 2 - 0.1),
      new THREE.MeshBasicMaterial({
        color: 0x2ef2ff,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    scanFill.rotation.x = -Math.PI / 2;
    this.scanReticle.add(scanFill);
    this.scanReticle.visible = false;
    this.group.add(this.scanReticle);

    // LAN Opponent Ghost Reticle (glides over self board!)
    this.ghostReticle = createCornerBracketReticle(1.06, 0xff2d8d);
    const ghostOuter = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.37, 28),
      new THREE.MeshBasicMaterial({
        color: 0xff2d8d,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    ghostOuter.rotation.x = -Math.PI / 2;
    const ghostDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.075, 16),
      new THREE.MeshBasicMaterial({
        color: 0xffb3d6,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    ghostDot.rotation.x = -Math.PI / 2;
    this.ghostReticle.add(ghostOuter, ghostDot);
    this.ghostReticle.visible = false;
    this.group.add(this.ghostReticle);

    // Subtle cloak plane shown when intact player modules are hidden in Hotseat Quick Battle
    this.cloakMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(gridSpan - 0.05, gridSpan - 0.05),
      new THREE.MeshBasicMaterial({
        color: 0x164a66,
        transparent: true,
        opacity: 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.cloakMesh.rotation.x = -Math.PI / 2;
    this.cloakMesh.position.y = 0.21;
    this.cloakMesh.visible = false;
    this.group.add(this.cloakMesh);
  }

  setCaption(text: string): void {
    const oldMap = this.captionMat.map;
    this.captionMat.map = createCaptionTexture(
      text,
      this.side === 'self' ? 'rgba(94, 244, 255, 0.85)' : 'rgba(255, 92, 168, 0.85)',
    );
    this.captionMat.needsUpdate = true;
    oldMap?.dispose();
  }

  setCloaked(cloaked: boolean): void {
    this.cloakMesh.visible = cloaked;
  }

  setActiveEmphasis(active: boolean): void {
    this.activeTurnBoost = active ? 1 : 0;
  }

  worldPointForCell(row: number, col: number, yOffset = 0.22): THREE.Vector3 {
    const local = tileLocalPosition(row, col);
    local.y = yOffset;
    return this.group.localToWorld(local);
  }

  localToGrid(localPoint: THREE.Vector3): GridCoord | null {
    const halfSpan = (BOARD_SIZE * TILE_STEP) / 2;
    const col = Math.floor((localPoint.x + halfSpan) / TILE_STEP);
    const row = Math.floor((localPoint.z + halfSpan) / TILE_STEP);
    if (row < 0 || row >= BOARD_SIZE || col < 0 || col >= BOARD_SIZE) return null;
    return { row, col };
  }

  syncResonators(list: PlacedResonator[], shatteredIds: Set<string>, colorMode: 'cyan' | 'magenta', instant = false): void {
    const keep = new Set<string>();
    for (const r of list) {
      if (shatteredIds.has(r.id)) continue;
      keep.add(r.id);
      let handle = this.resonators.get(r.id);
      const center = resonatorCenterLocal(r.row, r.col, r.size, r.orientation);
      const yaw = orientationToYaw(r.orientation);
      if (!handle) {
        handle = createResonatorMesh(r.id, r.type, r.size, colorMode);
        handle.group.position.copy(center);
        handle.targetPosition.copy(center);
        handle.currentYaw = yaw;
        handle.targetYaw = yaw;
        if (!instant) handle.triggerPlaceBounce();
        this.resonatorLayer.add(handle.group);
        this.resonators.set(r.id, handle);
      } else {
        const rotated = Math.abs(handle.targetYaw - yaw) > 0.01;
        const moved = handle.targetPosition.distanceToSquared(center) > 0.01;
        handle.setMode(colorMode);
        handle.targetPosition.copy(center);
        handle.targetYaw = yaw;
        if (instant) {
          handle.group.position.copy(center);
          handle.currentYaw = yaw;
        } else if (rotated) {
          handle.triggerRotateFlash();
        } else if (moved) {
          handle.triggerPlaceBounce();
        }
      }
    }

    for (const [id, handle] of this.resonators.entries()) {
      if (!keep.has(id)) {
        this.resonatorLayer.remove(handle.group);
        handle.dispose();
        this.resonators.delete(id);
      }
    }
  }

  triggerResonatorReject(id: string): void {
    this.resonators.get(id)?.triggerRejectShake();
  }

  syncShatteredHolograms(shattered: PlacedResonator[], colorHex: number): void {
    const keep = new Set<string>();
    for (const r of shattered) {
      keep.add(r.id);
      if (!this.holograms.has(r.id)) {
        const holo = createShatteredHologram(r, colorHex);
        this.hologramLayer.add(holo.group);
        this.holograms.set(r.id, holo);
      }
    }
    for (const [id, holo] of this.holograms.entries()) {
      if (!keep.has(id)) {
        this.hologramLayer.remove(holo.group);
        holo.dispose();
        this.holograms.delete(id);
      }
    }
  }

  syncShots(shots: Record<string, ShotMark>, immediate = false): void {
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const cell = this.tiles[row]![col]!;
        const nextMark = shots[coordKey(row, col)] ?? null;
        if (cell.mark === nextMark) continue;
        this.setTileMark(cell, nextMark, immediate);
      }
    }
  }

  private setTileMark(cell: TileCell, mark: ShotMark | null, immediate: boolean): void {
    if (cell.markerGroup) {
      this.markerLayer.remove(cell.markerGroup);
      cell.markerGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof THREE.Material) {
          obj.material.dispose();
        }
      });
      cell.markerGroup = null;
    }

    cell.mark = mark;
    const basePos = tileLocalPosition(cell.row, cell.col);

    if (mark === 'miss') {
      cell.targetY = -0.26;
      if (immediate) cell.offsetY = -0.26;
      else cell.velocityY -= 4.8;
      const g = new THREE.Group();
      g.position.set(basePos.x, 0.01, basePos.z);
      const outer = new THREE.Mesh(
        this.voidRingGeo,
        new THREE.MeshBasicMaterial({ color: COLOR_VOID_RING, transparent: true, opacity: 0.72 }),
      );
      const inner = new THREE.Mesh(
        this.voidInnerGeo,
        new THREE.MeshBasicMaterial({ color: 0x89c4ea, transparent: true, opacity: 0.45 }),
      );
      g.add(outer, inner);
      this.markerLayer.add(g);
      cell.markerGroup = g;
    } else if (mark === 'cleared') {
      cell.targetY = -0.14;
      if (immediate) cell.offsetY = -0.14;
      const g = new THREE.Group();
      g.position.set(basePos.x, 0.06, basePos.z);
      const diamond = new THREE.Mesh(
        this.clearedGeo,
        new THREE.MeshBasicMaterial({ color: COLOR_CLEARED_MARK, transparent: true, opacity: 0.55 }),
      );
      g.add(diamond);
      this.markerLayer.add(g);
      cell.markerGroup = g;
    } else if (mark === 'hit') {
      cell.targetY = -0.09;
      if (immediate) cell.offsetY = -0.09;
      else cell.velocityY -= 7.2;
      const g = new THREE.Group();
      g.position.set(basePos.x, 0.14, basePos.z);
      const ring = new THREE.Mesh(
        this.hitRingGeo,
        new THREE.MeshBasicMaterial({
          color: this.side === 'enemy' ? 0xff2d8d : 0xff4978,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      const ember = new THREE.Mesh(
        this.hitCoreGeo,
        new THREE.MeshBasicMaterial({
          color: 0xffd644,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
        }),
      );
      ember.position.y = 0.14;
      g.add(ring, ember);
      this.markerLayer.add(g);
      cell.markerGroup = g;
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
      group.position.set(topLeft.x + TILE_STEP / 2, 0.25, topLeft.z + TILE_STEP / 2);

      const accent = scan.count === 0 ? 0x4da0c0 : scan.count === 1 ? 0x2ef2ff : 0xffd644;
      const border = createCornerBracketReticle(TILE_STEP * 2 - 0.12, accent);
      group.add(border);

      const texture = createScanBadgeTexture(scan.label);
      const badgeGeo = new THREE.PlaneGeometry(0.68, 0.68);
      const badgeMat = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
      });
      const badge = new THREE.Mesh(badgeGeo, badgeMat);
      badge.rotation.x = -Math.PI / 2.9;
      badge.position.y = 0.22;
      group.add(badge);

      this.scanLayer.add(group);
      this.scanOverlays.set(key, {
        key,
        label: scan.label,
        group,
        texture,
        dispose() {
          badgeGeo.dispose();
          badgeMat.dispose();
          texture.dispose();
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
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        this.tiles[row]![col]!.highlight = 'none';
      }
    }
    this.hoverReticle.visible = false;
    this.scanReticle.visible = false;
  }

  setTargetHover(coord: GridCoord | null, tool: TargetTool): void {
    this.clearHighlights();
    if (!coord) return;
    const pos = tileLocalPosition(coord.row, coord.col);

    if (tool === 'scan') {
      const ar = Math.max(0, Math.min(BOARD_SIZE - 2, coord.row));
      const ac = Math.max(0, Math.min(BOARD_SIZE - 2, coord.col));
      for (let dr = 0; dr < 2; dr += 1) {
        for (let dc = 0; dc < 2; dc += 1) {
          this.tiles[ar + dr]![ac + dc]!.highlight = 'scan';
        }
      }
      const tl = tileLocalPosition(ar, ac);
      this.scanReticle.position.set(tl.x + TILE_STEP / 2, 0.34, tl.z + TILE_STEP / 2);
      this.scanReticle.visible = true;
      return;
    }

    const centerCell = this.tiles[coord.row]?.[coord.col];
    if (!centerCell || centerCell.mark !== null) return;
    centerCell.highlight = 'hover';
    this.hoverReticle.position.set(pos.x, 0.34, pos.z);
    this.hoverReticle.visible = true;

    if (tool === 'ricochet') {
      for (const [dr, dc] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        const neighbor = this.tiles[coord.row + dr]?.[coord.col + dc];
        if (neighbor && neighbor.mark === null) {
          neighbor.highlight = 'ricochet';
        }
      }
    }
  }

  setPlacementPreview(
    spec: { type: ResonatorType; size: number; row: number; col: number; orientation: Orientation; valid: boolean } | null,
    didRotate = false,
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
      const tile = this.tiles[c.row]?.[c.col];
      if (!tile) continue;
      tile.highlight = spec.valid ? 'valid' : 'invalid';
      if (changed) {
        tile.velocityY = Math.max(tile.velocityY, spec.valid ? 4.4 : 2.2);
      }
    }

    const mode = spec.valid ? 'valid' : 'invalid';
    const center = resonatorCenterLocal(spec.row, spec.col, spec.size, spec.orientation);
    center.y = 0.32;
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

  setGhostCursor(coord: GridCoord | null): void {
    this.ghostCoord = coord;
    if (!coord) {
      this.ghostVisible = false;
      this.ghostReticle.visible = false;
      return;
    }
    const pos = tileLocalPosition(coord.row, coord.col);
    this.ghostTargetPos.set(pos.x, 0.36, pos.z);
    if (!this.ghostVisible) {
      this.ghostReticle.position.copy(this.ghostTargetPos);
      this.ghostVisible = true;
      this.ghostReticle.visible = true;
    }
  }

  applyWaveImpulse(originRow: number, originCol: number, strength: number, radius: number, colorHex: number): void {
    const color = new THREE.Color(colorHex);
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const dist = Math.hypot(row - originRow, col - originCol);
        if (dist > radius) continue;
        const falloff = 1 - dist / (radius + 0.35);
        this.tiles[row]![col]!.pendingRipples.push({
          delay: dist * 0.045,
          impulse: -strength * falloff,
          flash: Math.min(1.3, falloff * 1.15),
          color,
        });
      }
    }
  }

  bounceCell(row: number, col: number, velocity = 3.2, colorHex?: number): void {
    const cell = this.tiles[row]?.[col];
    if (!cell) return;
    cell.velocityY += velocity;
    if (colorHex !== undefined) {
      cell.flash = Math.max(cell.flash, 0.75);
      cell.flashColor.setHex(colorHex);
    }
  }

  update(time: number, dt: number, reducedMotion: boolean): void {
    const breathScale = reducedMotion ? 0.15 : 1;

    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        const cell = this.tiles[row]![col]!;

        // Process delayed trampoline shockwave impulses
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

        const isGhost =
          this.ghostVisible && this.ghostCoord !== null && this.ghostCoord.row === row && this.ghostCoord.col === col;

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

        // Underdamped spring for crisp tactile trampoline feel
        const stiffness = 195;
        const damping = 12.5;
        const accel = (desiredY - cell.offsetY) * stiffness - cell.velocityY * damping;
        cell.velocityY += accel * dt;
        cell.offsetY += cell.velocityY * dt;
        cell.mesh.position.y = cell.offsetY;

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

        // Emissive breathing + highlight + wave reflection flash
        const waveGlow = (wave * 0.5 + 0.5) * 0.24 + this.activeTurnBoost * 0.16;
        cell.mat.color.copy(cell.baseColor);
        cell.mat.emissive.copy(cell.baseEmissive);
        let emissiveIntensity = 0.58 + waveGlow;

        if (cell.mark === 'miss') {
          cell.mat.color.multiplyScalar(0.55);
          emissiveIntensity = 0.2;
        } else if (cell.mark === 'cleared') {
          cell.mat.color.multiplyScalar(0.72);
          emissiveIntensity = 0.26;
        } else if (cell.mark === 'hit') {
          cell.mat.emissive.setHex(0xff2d8d);
          emissiveIntensity = 0.72 + Math.sin(time * 6 + row * 1.3) * 0.16;
        }

        if (cell.highlight === 'hover') {
          cell.mat.emissive.copy(this.accent).lerp(COLOR_GOLD, 0.38);
          emissiveIntensity = 1.35;
        } else if (cell.highlight === 'valid') {
          cell.mat.emissive.copy(COLOR_VALID);
          emissiveIntensity = 1.25;
        } else if (cell.highlight === 'invalid') {
          cell.mat.emissive.copy(COLOR_INVALID);
          emissiveIntensity = 1.3;
        } else if (cell.highlight === 'scan') {
          cell.mat.emissive.copy(COLOR_CYAN).lerp(COLOR_GOLD, 0.45);
          emissiveIntensity = 1.15;
        } else if (cell.highlight === 'ricochet') {
          cell.mat.emissive.copy(COLOR_GOLD);
          emissiveIntensity = 0.9 + Math.sin(time * 12) * 0.25;
        } else if (isGhost) {
          cell.mat.emissive.copy(COLOR_MAGENTA);
          emissiveIntensity = 1.15;
        }

        if (cell.flash > 0.005) {
          cell.flash = Math.max(0, cell.flash - dt * 2.5);
          cell.mat.emissive.lerp(cell.flashColor, Math.min(1, cell.flash));
          emissiveIntensity += cell.flash * 1.65;
        }

        cell.mat.emissiveIntensity = emissiveIntensity;
      }
    }

    for (const handle of this.resonators.values()) {
      handle.update(time, dt);
    }
    this.previewHandle?.update(time, dt);
    for (const holo of this.holograms.values()) {
      holo.update(time);
    }

    if (this.hoverReticle.visible) {
      const pulse = 1 + Math.sin(time * 9) * 0.045;
      this.hoverReticle.scale.setScalar(pulse);
    }
    if (this.scanReticle.visible) {
      const pulse = 1 + Math.sin(time * 7) * 0.025;
      this.scanReticle.scale.setScalar(pulse);
    }
    if (this.ghostVisible) {
      this.ghostReticle.position.lerp(this.ghostTargetPos, Math.min(1, dt * 15));
      this.ghostReticle.rotation.y = time * 1.4;
      const pulse = 1 + Math.sin(time * 11) * 0.08;
      this.ghostReticle.scale.setScalar(pulse);
    }

    if (this.cloakMesh.visible) {
      (this.cloakMesh.material as THREE.MeshBasicMaterial).opacity = 0.1 + Math.sin(time * 3.1) * 0.035;
    }
    this.rimMat.opacity = 0.72 + this.activeTurnBoost * 0.25;
  }

  dispose(): void {
    this.tileGeo.dispose();
    this.voidRingGeo.dispose();
    this.voidInnerGeo.dispose();
    this.clearedGeo.dispose();
    this.hitRingGeo.dispose();
    this.hitCoreGeo.dispose();
    this.captionMat.map?.dispose();
    this.captionMat.dispose();
    for (const tex of this.disposedTextures) tex.dispose();
    for (const h of this.resonators.values()) h.dispose();
    this.previewHandle?.dispose();
    for (const holo of this.holograms.values()) holo.dispose();
    for (const scan of this.scanOverlays.values()) scan.dispose();
  }
}
