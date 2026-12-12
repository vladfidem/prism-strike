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
import {
  createCaptionTexture,
  createRulerTexture,
  createScanBadgeTexture,
  type TechSurfaceMaps,
} from './textures';
import { TileGrid, tileLocalPosition, type TileCellState } from './tile-grid';

export type BoardSide = 'self' | 'enemy';
export type TargetTool = 'fire' | 'scan' | 'ricochet';

interface ScanOverlayHandle {
  key: string;
  label: string;
  group: THREE.Group;
  texture: THREE.CanvasTexture;
  dispose: () => void;
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
const NUMBERS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

const COLOR_VOID_RING = 0x4b7ea6;
const COLOR_CLEARED_MARK = 0x3b4d70;

function createCornerBracketReticle(span: number, colorHex: number): { group: THREE.Group; dispose: () => void } {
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

  private readonly accentHex: number;
  private readonly anisotropy: number;
  private readonly tileGrid: TileGrid;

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
  private readonly rimLineMat: THREE.LineBasicMaterial;
  private readonly rimGlowMat: THREE.MeshBasicMaterial;
  private readonly captionMat: THREE.MeshBasicMaterial;
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];
  private readonly extraDisposers: Array<() => void> = [];

  private activeTurnBoost = 0;

  constructor(side: BoardSide, caption: string, techMaps: TechSurfaceMaps, anisotropy = 4) {
    this.side = side;
    this.anisotropy = anisotropy;
    this.accentHex = side === 'self' ? 0x2ef2ff : 0xff2d8d;

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.ownedGeometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.ownedMaterials.push(m);
      return m;
    };

    const gridSpan = BOARD_SIZE * TILE_STEP;
    const frameSpan = gridSpan + 1.54;

    // Floating obsidian anodized chassis slab with brushed micro-texture and IBL sheen
    const baseGeo = trackGeo(new THREE.BoxGeometry(frameSpan, 0.46, frameSpan));
    const baseMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: side === 'self' ? 0x091328 : 0x1a0e29,
        metalness: 0.84,
        roughness: 0.3,
        roughnessMap: techMaps.roughnessMap,
        bumpMap: techMaps.bumpMap,
        bumpScale: 0.01,
        clearcoat: 0.55,
        clearcoatRoughness: 0.28,
        envMapIntensity: 1.25,
      }),
    );
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = -0.36;
    this.group.add(base);

    // Subtle luminous recessed seam backdrop under tile gaps
    const grooveMesh = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(gridSpan + 0.08, gridSpan + 0.08)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: side === 'self' ? 0x144966 : 0x621844,
          transparent: true,
          opacity: 0.62,
        }),
      ),
    );
    grooveMesh.rotation.x = -Math.PI / 2;
    grooveMesh.position.y = -0.115;
    this.group.add(grooveMesh);

    // Recessed lower hover plate
    const under = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(frameSpan - 0.9, 0.14, frameSpan - 0.9)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x050812, metalness: 0.65, roughness: 0.55 })),
    );
    under.position.y = -0.66;
    this.group.add(under);

    // Crisp luminous perimeter neon rim (actually bound to rimLineMat + volumetric rimGlowMat!)
    const rimBox = new THREE.BoxGeometry(frameSpan + 0.04, 0.08, frameSpan + 0.04);
    const rimEdges = trackGeo(new THREE.EdgesGeometry(rimBox));
    rimBox.dispose();
    this.rimLineMat = trackMat(
      new THREE.LineBasicMaterial({
        color: this.accentHex,
        transparent: true,
        opacity: 0.72,
      }),
    );
    const rim = new THREE.LineSegments(rimEdges, this.rimLineMat);
    rim.position.y = -0.11;
    this.group.add(rim);

    // Subtle 3D volumetric neon rail bars along the four chassis edges (anti-aliased & HDR bloom friendly)
    this.rimGlowMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: this.accentHex,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const railHGeo = trackGeo(new THREE.BoxGeometry(frameSpan + 0.06, 0.036, 0.036));
    const railVGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.036, frameSpan + 0.06));
    for (const s of [-1, 1]) {
      const hRail = new THREE.Mesh(railHGeo, this.rimGlowMat);
      hRail.position.set(0, -0.11, s * (frameSpan / 2 + 0.01));
      const vRail = new THREE.Mesh(railVGeo, this.rimGlowMat);
      vRail.position.set(s * (frameSpan / 2 + 0.01), -0.11, 0);
      this.group.add(hRail, vRail);
    }

    // Glowing corner brackets on deck top
    const frameCorners = createCornerBracketReticle(frameSpan + 0.24, this.accentHex);
    frameCorners.group.position.y = -0.09;
    this.group.add(frameCorners.group);
    this.extraDisposers.push(frameCorners.dispose);

    // HiDPI coordinate rulers elevated slightly on frame lip
    const rulerCss = side === 'self' ? 'rgba(154, 246, 255, 0.94)' : 'rgba(255, 166, 214, 0.94)';
    const colTex = createRulerTexture(LETTERS, true, rulerCss, anisotropy);
    const rowTex = createRulerTexture(NUMBERS, false, rulerCss, anisotropy);
    this.ownedTextures.push(colTex, rowTex);

    const colStrip = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(gridSpan, 0.56)),
      trackMat(new THREE.MeshBasicMaterial({ map: colTex, transparent: true, depthWrite: false })),
    );
    colStrip.rotation.x = -Math.PI / 2;
    colStrip.position.set(0, 0.135, -gridSpan / 2 - 0.5);
    this.group.add(colStrip);

    const rowStrip = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(0.52, gridSpan)),
      trackMat(new THREE.MeshBasicMaterial({ map: rowTex, transparent: true, depthWrite: false })),
    );
    rowStrip.rotation.x = -Math.PI / 2;
    rowStrip.position.set(-gridSpan / 2 - 0.48, 0.135, 0);
    this.group.add(rowStrip);

    // Front deck caption strip tilted gently toward the 42.5° camera for razor-sharp legibility
    const captionTex = createCaptionTexture(caption, this.captionColorCss(), anisotropy);
    this.captionMat = trackMat(new THREE.MeshBasicMaterial({ map: captionTex, transparent: true, depthWrite: false }));
    const captionMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(7.2, 1.02)), this.captionMat);
    captionMesh.rotation.x = -Math.PI / 3.05;
    captionMesh.position.set(0, 0.14, gridSpan / 2 + 1.18);
    this.group.add(captionMesh);

    // Instanced 10×10 beveled tile matrix (1 draw call per board!)
    this.tileGrid = new TileGrid(side, this.accentHex, techMaps);
    this.group.add(this.tileGrid.mesh);

    // Shared socket marker geometries (higher segment counts for smooth circles)
    this.voidRingGeo = trackGeo(new THREE.RingGeometry(0.21, 0.29, 32));
    this.voidRingGeo.rotateX(-Math.PI / 2);
    this.voidInnerGeo = trackGeo(new THREE.RingGeometry(0.06, 0.095, 24));
    this.voidInnerGeo.rotateX(-Math.PI / 2);
    this.clearedGeo = trackGeo(new THREE.RingGeometry(0.08, 0.135, 4));
    this.clearedGeo.rotateX(-Math.PI / 2);
    this.hitRingGeo = trackGeo(new THREE.RingGeometry(0.24, 0.35, 6));
    this.hitRingGeo.rotateX(-Math.PI / 2);
    this.hitCoreGeo = trackGeo(new THREE.OctahedronGeometry(0.145, 0));

    // Invisible plane spanning exact grid bounds for reliable drag raycasting
    this.hitPlane = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(gridSpan, gridSpan)),
      trackMat(new THREE.MeshBasicMaterial({ visible: false })),
    );
    this.hitPlane.rotation.x = -Math.PI / 2;
    this.hitPlane.position.y = 0.16;
    this.hitPlane.userData = { side, isBoardPlane: true };
    this.group.add(this.hitPlane);

    this.group.add(this.markerLayer, this.resonatorLayer, this.hologramLayer, this.scanLayer, this.previewLayer);

    // Laser lock reticle (single tile)
    const hoverBracket = createCornerBracketReticle(0.96, 0xffd644);
    this.hoverReticle = hoverBracket.group;
    this.extraDisposers.push(hoverBracket.dispose);
    const crossRing = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(0.18, 0.22, 32)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
    );
    crossRing.rotation.x = -Math.PI / 2;
    this.hoverReticle.add(crossRing);
    this.hoverReticle.visible = false;
    this.group.add(this.hoverReticle);

    // Echo scan 2×2 reticle
    const scanBracket = createCornerBracketReticle(TILE_STEP * 2 - 0.04, 0xffd644);
    this.scanReticle = scanBracket.group;
    this.extraDisposers.push(scanBracket.dispose);
    const scanFill = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(TILE_STEP * 2 - 0.1, TILE_STEP * 2 - 0.1)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x2ef2ff,
          transparent: true,
          opacity: 0.16,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
    );
    scanFill.rotation.x = -Math.PI / 2;
    this.scanReticle.add(scanFill);
    this.scanReticle.visible = false;
    this.group.add(this.scanReticle);

    // LAN Opponent Ghost Reticle
    const ghostBracket = createCornerBracketReticle(1.06, 0xff2d8d);
    this.ghostReticle = ghostBracket.group;
    this.extraDisposers.push(ghostBracket.dispose);
    const ghostOuter = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(0.32, 0.37, 36)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xff2d8d,
          transparent: true,
          opacity: 0.88,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
    );
    ghostOuter.rotation.x = -Math.PI / 2;
    const ghostDot = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(0.075, 24)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xffb3d6,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
    );
    ghostDot.rotation.x = -Math.PI / 2;
    this.ghostReticle.add(ghostOuter, ghostDot);
    this.ghostReticle.visible = false;
    this.group.add(this.ghostReticle);

    // Cloak plane for Quick Battle privacy
    this.cloakMesh = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(gridSpan - 0.05, gridSpan - 0.05)),
      trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x164a66,
          transparent: true,
          opacity: 0.14,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      ),
    );
    this.cloakMesh.rotation.x = -Math.PI / 2;
    this.cloakMesh.position.y = 0.21;
    this.cloakMesh.visible = false;
    this.group.add(this.cloakMesh);
  }

  private captionColorCss(): string {
    return this.side === 'self' ? 'rgba(182, 249, 255, 0.98)' : 'rgba(255, 178, 220, 0.98)';
  }

  setCaption(text: string): void {
    const oldMap = this.captionMat.map;
    this.captionMat.map = createCaptionTexture(text, this.captionColorCss(), this.anisotropy);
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
        const cell = this.tileGrid.cells[row]![col]!;
        const nextMark = shots[coordKey(row, col)] ?? null;
        if (cell.mark === nextMark) continue;
        this.setTileMark(cell, nextMark, immediate);
      }
    }
  }

  private clearCellMarker(cell: TileCellState): void {
    if (!cell.markerGroup) return;
    this.markerLayer.remove(cell.markerGroup);
    cell.markerGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.Material) {
        obj.material.dispose();
      }
    });
    cell.markerGroup = null;
  }

  private setTileMark(cell: TileCellState, mark: ShotMark | null, immediate: boolean): void {
    this.clearCellMarker(cell);
    cell.mark = mark;

    if (mark === 'miss') {
      cell.targetY = -0.26;
      if (immediate) cell.offsetY = -0.26;
      else cell.velocityY -= 4.8;
      const g = new THREE.Group();
      g.position.set(cell.baseX, 0.01, cell.baseZ);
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
      g.position.set(cell.baseX, 0.06, cell.baseZ);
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
      g.position.set(cell.baseX, 0.14, cell.baseZ);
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
      group.add(border.group);

      const texture = createScanBadgeTexture(scan.label, this.anisotropy);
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
          border.dispose();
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
    this.tileGrid.clearHighlights();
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
          this.tileGrid.cells[ar + dr]![ac + dc]!.highlight = 'scan';
        }
      }
      const tl = tileLocalPosition(ar, ac);
      this.scanReticle.position.set(tl.x + TILE_STEP / 2, 0.34, tl.z + TILE_STEP / 2);
      this.scanReticle.visible = true;
      return;
    }

    const centerCell = this.tileGrid.getCell(coord.row, coord.col);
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
    this.tileGrid.applyWaveImpulse(originRow, originCol, strength, radius, colorHex);
  }

  bounceCell(row: number, col: number, velocity = 3.2, colorHex?: number): void {
    this.tileGrid.bounceCell(row, col, velocity, colorHex);
  }

  update(time: number, dt: number, reducedMotion: boolean): void {
    const ghostRow = this.ghostVisible && this.ghostCoord ? this.ghostCoord.row : -1;
    const ghostCol = this.ghostVisible && this.ghostCoord ? this.ghostCoord.col : -1;
    this.tileGrid.update(time, dt, reducedMotion, this.activeTurnBoost, ghostRow, ghostCol);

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

    // Active board perimeter glows cleanly without over-blooming
    const turnPulse = this.activeTurnBoost > 0 ? 0.5 + Math.sin(time * 3.2) * 0.5 : 0;
    this.rimLineMat.opacity = 0.44 + this.activeTurnBoost * (0.28 + turnPulse * 0.12);
    this.rimGlowMat.opacity = 0.16 + this.activeTurnBoost * (0.24 + turnPulse * 0.12);
  }

  dispose(): void {
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        this.clearCellMarker(this.tileGrid.cells[row]![col]!);
      }
    }
    this.tileGrid.dispose();
    this.captionMat.map?.dispose();
    for (const tex of this.ownedTextures) tex.dispose();
    for (const geo of this.ownedGeometries) geo.dispose();
    for (const mat of this.ownedMaterials) mat.dispose();
    for (const fn of this.extraDisposers) fn();
    for (const h of this.resonators.values()) h.dispose();
    this.previewHandle?.dispose();
    for (const holo of this.holograms.values()) holo.dispose();
    for (const scan of this.scanOverlays.values()) scan.dispose();
  }
}
