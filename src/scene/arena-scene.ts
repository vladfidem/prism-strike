import * as THREE from 'three';
import {
  BOARD_SIZE,
  generateRandomFleet,
  getResonatorCells,
  type EchoScanEntry,
  type GridCoord,
  type Orientation,
  type PlacedResonator,
  type ResonatorType,
  type ShotMark,
} from '../game/engine.mjs';
import { BoardView, type BoardSide, type TargetTool } from './board-view';
import { createArenaEnvironment, type ArenaEnvironment } from './environment';
import { createPostFxRig, type PostFxRig } from './post-fx';
import {
  loadQualityPreset,
  resolveQualityProfile,
  saveQualityPreset,
  type QualityPreset,
  type ResolvedQualityProfile,
} from './quality';
import { TILE_STEP } from './resonator-meshes';
import { createTechSurfaceMaps, type TechSurfaceMaps } from './textures';
import { ArenaVfx, type PopupTone } from './vfx';

export type CameraFocusMode = 'lobby' | 'placement' | 'battle' | 'quick-battle' | 'victory';

export interface ArenaCallbacks {
  onCellHover: (side: BoardSide | null, coord: GridCoord | null) => void;
  onCellClick: (side: BoardSide, coord: GridCoord) => void;
  onCellRightClick: (side: BoardSide, coord: GridCoord) => void;
  onPlacementDragStart: (coord: GridCoord) => boolean;
  onPlacementDragEnd: (coord: GridCoord | null) => void;
}

export class ArenaScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private postFx: PostFxRig;
  private readonly environment: ArenaEnvironment;
  private readonly techMaps: TechSurfaceMaps;
  private readonly selfBoard: BoardView;
  private readonly enemyBoard: BoardView;
  private readonly vfx: ArenaVfx;

  private qualityPreset: QualityPreset;
  private qualityProfile: ResolvedQualityProfile;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly parallaxTarget = new THREE.Vector2();
  private readonly parallaxCurrent = new THREE.Vector2();
  private readonly camPosCurrent = new THREE.Vector3(0, 22, 24);
  private readonly camLookCurrent = new THREE.Vector3(0, 0, 0);

  private width: number;
  private height: number;
  private focusMode: CameraFocusMode = 'lobby';
  private reducedMotion = false;
  private rafId = 0;
  private lastTime = 0;
  private simTime = 0;
  private hitStopRemaining = 0;
  private shakeIntensity = 0;
  private lastHoveredKey = '';

  private pointerDownPos: { x: number; y: number } | null = null;
  private pointerDownSide: BoardSide | null = null;
  private pointerDownCoord: GridCoord | null = null;
  private isDraggingPlacement = false;
  private externalDragging = false;
  private latestHoverSide: BoardSide | null = null;
  private latestHoverCoord: GridCoord | null = null;

  private readonly handleResizeBound: () => void;
  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerDownBound: (e: PointerEvent) => void;
  private readonly handlePointerUpBound: (e: PointerEvent) => void;
  private readonly handlePointerLeaveBound: () => void;
  private readonly handleContextMenuBound: (e: MouseEvent) => void;
  private readonly handleOrientationBound: (e: DeviceOrientationEvent) => void;

  constructor(
    private readonly container: HTMLElement,
    popupContainer: HTMLElement,
    private readonly callbacks: ArenaCallbacks,
    captions: { self: string; enemy: string },
  ) {
    this.width = Math.max(1, container.clientWidth);
    this.height = Math.max(1, container.clientHeight);
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    this.qualityPreset = loadQualityPreset();
    this.qualityProfile = resolveQualityProfile(this.qualityPreset);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060914);
    this.scene.fog = new THREE.FogExp2(0x060914, 0.0135);

    this.camera = new THREE.PerspectiveCamera(36, this.width / this.height, 0.5, 160);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    const initialPr = Math.min(window.devicePixelRatio || 1, this.qualityProfile.pixelRatioCap);
    this.renderer.setPixelRatio(initialPr);
    this.renderer.setSize(this.width, this.height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    // Rich cool-indigo / cyan / magenta studio tabletop lighting paired with procedural IBL
    this.scene.add(new THREE.AmbientLight(0x88a8ec, 0.52));
    this.scene.add(new THREE.HemisphereLight(0x7be0ff, 0x260c30, 0.58));

    const keyLight = new THREE.DirectionalLight(0xf0f7ff, 1.35);
    keyLight.position.set(4, 26, 16);
    this.scene.add(keyLight);

    const cyanRim = new THREE.PointLight(0x2ef2ff, 22, 34, 1.35);
    cyanRim.position.set(-10.2, 6.8, 7.2);
    this.scene.add(cyanRim);

    const magentaRim = new THREE.PointLight(0xff2d8d, 30, 38, 1.25);
    magentaRim.position.set(9.8, 7.2, 5.4);
    this.scene.add(magentaRim);

    // Procedural neon IBL environment, anti-aliased GLSL horizon grid, and soft bokeh field
    this.environment = createArenaEnvironment(this.renderer, this.scene, this.qualityProfile);

    const maxAniso = Math.min(this.qualityProfile.maxAnisotropy, this.renderer.capabilities.getMaxAnisotropy());
    this.techMaps = createTechSurfaceMaps(maxAniso);

    // Dual floating matrices (InstancedMesh 10×10 tiles = 2 draw calls total)
    this.selfBoard = new BoardView('self', captions.self, this.techMaps, maxAniso);
    this.enemyBoard = new BoardView('enemy', captions.enemy, this.techMaps, maxAniso);
    this.scene.add(this.selfBoard.group, this.enemyBoard.group);
    this.layoutBoards(true);

    this.vfx = new ArenaVfx(this.scene, popupContainer);
    this.vfx.setMaxShards(this.qualityProfile.maxShards);
    this.postFx = createPostFxRig(
      this.renderer,
      this.scene,
      this.camera,
      this.width,
      this.height,
      initialPr,
      this.qualityProfile,
    );

    const { pos, look } = this.computeDesiredCamera();
    this.camPosCurrent.copy(pos);
    this.camLookCurrent.copy(look);
    this.camera.position.copy(pos);
    this.camera.lookAt(look);

    this.showLobbyShowcase();

    this.handleResizeBound = this.onResize.bind(this);
    this.handlePointerMoveBound = this.onPointerMove.bind(this);
    this.handlePointerDownBound = this.onPointerDown.bind(this);
    this.handlePointerUpBound = this.onPointerUp.bind(this);
    this.handlePointerLeaveBound = this.onPointerLeave.bind(this);
    this.handleContextMenuBound = this.onContextMenu.bind(this);
    this.handleOrientationBound = this.onDeviceOrientation.bind(this);

    const dom = this.renderer.domElement;
    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('pointermove', this.handlePointerMoveBound);
    window.addEventListener('pointerup', this.handlePointerUpBound);
    window.addEventListener('deviceorientation', this.handleOrientationBound);
    dom.addEventListener('pointerdown', this.handlePointerDownBound);
    dom.addEventListener('pointerleave', this.handlePointerLeaveBound);
    dom.addEventListener('contextmenu', this.handleContextMenuBound);

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  private isPortrait(): boolean {
    return this.width / this.height < 1.02;
  }

  private layoutBoards(instant = false): void {
    const portrait = this.isPortrait();
    const selfTarget = portrait ? new THREE.Vector3(0, 0, 7.1) : new THREE.Vector3(-7.05, 0, 0.5);
    const enemyTarget = portrait ? new THREE.Vector3(0, 0, -7.1) : new THREE.Vector3(7.05, 0, -0.5);
    if (instant) {
      this.selfBoard.group.position.copy(selfTarget);
      this.enemyBoard.group.position.copy(enemyTarget);
    } else {
      this.selfBoard.group.position.lerp(selfTarget, 0.14);
      this.enemyBoard.group.position.lerp(enemyTarget, 0.14);
    }
  }

  private computeDesiredCamera(): { pos: THREE.Vector3; look: THREE.Vector3 } {
    const aspect = Math.max(0.45, this.width / this.height);
    const portrait = this.isPortrait();
    const selfCenter = portrait ? new THREE.Vector3(0, 0, 7.1) : new THREE.Vector3(-7.05, 0, 0.5);
    const enemyCenter = portrait ? new THREE.Vector3(0, 0, -7.1) : new THREE.Vector3(7.05, 0, -0.5);

    // Helper computing distance for a desired bounding width/depth at ~42.5 deg camera pitch
    const fitSpan = (worldW: number, worldD: number, look: THREE.Vector3, extraLift = 0) => {
      const vFov = THREE.MathUtils.degToRad(this.camera.fov);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      const distW = worldW / (2 * Math.tan(hFov / 2));
      const distH = worldD / (2 * Math.tan(vFov / 2));
      const dist = Math.max(distW, distH);
      const pitch = THREE.MathUtils.degToRad(42.5);
      const y = Math.sin(pitch) * dist + extraLift;
      const z = Math.cos(pitch) * dist;
      return {
        pos: new THREE.Vector3(look.x, y, look.z + z),
        look,
      };
    };

    if (this.focusMode === 'placement') {
      const look = selfCenter.clone().add(new THREE.Vector3(0, 0, portrait ? 1.35 : 0.9));
      return fitSpan(15.6, 13.4, look, -0.1);
    }

    if (this.focusMode === 'quick-battle') {
      const look = enemyCenter.clone().add(new THREE.Vector3(0, 0, 0.45));
      return fitSpan(15.2, 12.8, look, 0);
    }

    if (this.focusMode === 'lobby') {
      if (portrait) {
        return fitSpan(15.8, 22.0, new THREE.Vector3(0, 0, -0.8), 0.5);
      }
      const look = new THREE.Vector3(-4.95, -0.15, 0.35);
      return fitSpan(33.2, 16.4, look, -0.8);
    }

    // Standard side-by-side (desktop) or stacked (portrait / square) battle & victory
    if (portrait) {
      return fitSpan(15.4, 26.2, new THREE.Vector3(0, 0, 0.75), 0.5);
    }
    return fitSpan(31.2, 15.2, new THREE.Vector3(-0.15, 0, 0.35), 0);
  }

  setFocusMode(mode: CameraFocusMode): void {
    this.focusMode = mode;
  }

  getQualityPreset(): QualityPreset {
    return this.qualityPreset;
  }

  setQualityPreset(preset: QualityPreset): void {
    if (preset === this.qualityPreset) return;
    this.qualityPreset = preset;
    saveQualityPreset(preset);
    this.qualityProfile = resolveQualityProfile(preset);
    const pr = Math.min(window.devicePixelRatio || 1, this.qualityProfile.pixelRatioCap);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.width, this.height);
    this.vfx.setMaxShards(this.qualityProfile.maxShards);
    this.environment.applyQuality(this.renderer, this.qualityProfile);
    this.postFx.dispose();
    this.postFx = createPostFxRig(
      this.renderer,
      this.scene,
      this.camera,
      this.width,
      this.height,
      pr,
      this.qualityProfile,
    );
  }

  setCaptions(selfCaption: string, enemyCaption: string): void {
    this.selfBoard.setCaption(selfCaption);
    this.enemyBoard.setCaption(enemyCaption);
  }

  showLobbyShowcase(): void {
    let seed = 1337;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const leftFleet = generateRandomFleet(rng);
    const rightFleet = generateRandomFleet(rng);
    this.selfBoard.syncResonators(leftFleet, new Set(), 'cyan', true);
    this.selfBoard.syncShatteredHolograms([], 0x2ef2ff);
    this.selfBoard.syncShots({ '1,4': 'miss', '6,2': 'miss', '7,7': 'miss' }, true);
    this.selfBoard.syncScans([]);
    this.selfBoard.setCloaked(false);
    this.selfBoard.setGhostCursor(null);
    this.selfBoard.setPlacementPreview(null);
    this.selfBoard.setActiveEmphasis(true);

    this.enemyBoard.syncResonators(rightFleet, new Set(), 'magenta', true);
    this.enemyBoard.syncShatteredHolograms([], 0xff2d8d);
    this.enemyBoard.syncShots({ '2,5': 'miss', '5,6': 'hit', '8,3': 'miss' }, true);
    this.enemyBoard.syncScans([{ row: 4, col: 5, count: 2, label: '2+' }]);
    this.enemyBoard.setCloaked(false);
    this.enemyBoard.setActiveEmphasis(true);
    this.vfx.clearPopups();
  }

  syncPlacementBoard(resonators: PlacedResonator[], instant = false): void {
    this.selfBoard.syncResonators(resonators, new Set(), 'cyan', instant);
    this.selfBoard.syncShatteredHolograms([], 0x2ef2ff);
    this.selfBoard.syncShots({}, true);
    this.selfBoard.syncScans([]);
    this.selfBoard.setCloaked(false);
    this.selfBoard.setGhostCursor(null);
    this.selfBoard.setActiveEmphasis(true);

    this.enemyBoard.syncResonators([], new Set(), 'magenta', true);
    this.enemyBoard.syncShatteredHolograms([], 0xff2d8d);
    this.enemyBoard.syncShots({}, true);
    this.enemyBoard.syncScans([]);
    this.enemyBoard.setActiveEmphasis(false);
  }

  syncBattleBoards(params: {
    selfResonators: PlacedResonator[];
    selfShattered: PlacedResonator[];
    selfShots: Record<string, ShotMark>;
    selfScans: EchoScanEntry[];
    selfCloaked: boolean;
    enemyResonators: PlacedResonator[];
    enemyShattered: PlacedResonator[];
    enemyShots: Record<string, ShotMark>;
    enemyScans: EchoScanEntry[];
    isSelfTurn: boolean;
    immediate?: boolean;
  }): void {
    const imm = Boolean(params.immediate);
    this.selfBoard.setPlacementPreview(null);
    this.selfBoard.syncResonators(
      params.selfResonators,
      new Set(params.selfShattered.map((r) => r.id)),
      'cyan',
      imm,
    );
    this.selfBoard.syncShatteredHolograms(params.selfShattered, 0x2ef2ff);
    this.selfBoard.syncShots(params.selfShots, imm);
    this.selfBoard.syncScans(params.selfScans);
    this.selfBoard.setCloaked(params.selfCloaked);
    this.selfBoard.setActiveEmphasis(!params.isSelfTurn);

    this.enemyBoard.syncResonators(
      params.enemyResonators,
      new Set(params.enemyShattered.map((r) => r.id)),
      'magenta',
      imm,
    );
    this.enemyBoard.syncShatteredHolograms(params.enemyShattered, 0xff2d8d);
    this.enemyBoard.syncShots(params.enemyShots, imm);
    this.enemyBoard.syncScans(params.enemyScans);
    this.enemyBoard.setActiveEmphasis(params.isSelfTurn);
  }

  setPlacementPreview(
    spec: { type: ResonatorType; size: number; row: number; col: number; orientation: Orientation; valid: boolean } | null,
    didRotate = false,
  ): void {
    this.selfBoard.setPlacementPreview(spec, didRotate);
  }

  triggerSelfResonatorReject(id: string): void {
    this.selfBoard.triggerResonatorReject(id);
  }

  pulsePlacementCells(cells: GridCoord[]): void {
    for (const c of cells) {
      this.selfBoard.bounceCell(c.row, c.col, -3.4, 0x2ef2ff);
    }
  }

  setEnemyTargetHover(coord: GridCoord | null, tool: TargetTool): void {
    this.enemyBoard.setTargetHover(coord, tool);
  }

  clearHovers(): void {
    this.selfBoard.clearHighlights();
    this.enemyBoard.clearHighlights();
  }

  setOpponentGhostCursor(coord: GridCoord | null): void {
    this.selfBoard.setGhostCursor(coord);
  }

  startExternalDrag(): void {
    this.externalDragging = true;
    this.isDraggingPlacement = true;
  }

  launchShot(params: {
    targetSide: BoardSide;
    row: number;
    col: number;
    color: number;
    onImpact: () => void;
    originCell?: GridCoord;
  }): void {
    const sourceBoard = params.targetSide === 'enemy' ? this.selfBoard : this.enemyBoard;
    const targetBoard = params.targetSide === 'enemy' ? this.enemyBoard : this.selfBoard;
    const origin = params.originCell
      ? sourceBoard.worldPointForCell(params.originCell.row, params.originCell.col, 0.72)
      : sourceBoard.worldPointForCell(Math.floor(BOARD_SIZE / 2), params.targetSide === 'enemy' ? 8 : 1, 0.8);
    const dest = targetBoard.worldPointForCell(params.row, params.col, 0.25);
    this.vfx.launchParabolicBeam(origin, dest, params.color, params.onImpact, 0.34);
  }

  launchRicochet(params: {
    targetSide: BoardSide;
    from: GridCoord;
    to: GridCoord;
    onImpact: () => void;
  }): void {
    const board = params.targetSide === 'enemy' ? this.enemyBoard : this.selfBoard;
    this.vfx.launchRicochetArc(
      board.worldPointForCell(params.from.row, params.from.col, 0.45),
      board.worldPointForCell(params.to.row, params.to.col, 0.28),
      params.onImpact,
      0.21,
    );
  }

  playImpactFx(params: {
    targetSide: BoardSide;
    row: number;
    col: number;
    outcome: 'hit' | 'miss' | 'shattered';
    shatteredResonator?: PlacedResonator | null;
    popupText: string;
    popupTone: PopupTone;
  }): void {
    const board = params.targetSide === 'enemy' ? this.enemyBoard : this.selfBoard;
    const world = board.worldPointForCell(params.row, params.col, 0.25);

    if (params.outcome === 'miss') {
      board.applyWaveImpulse(params.row, params.col, 2.8, 2.1, 0x4b93c9);
      this.vfx.spawnComicPopup(world, params.popupText, 'void');
      return;
    }

    const accent = params.targetSide === 'enemy' ? 0xff2d8d : 0xff4978;
    const isShatter = params.outcome === 'shattered';
    this.vfx.spawnHitPillar(world, accent, isShatter);
    board.applyWaveImpulse(
      params.row,
      params.col,
      isShatter ? 9.6 : 6.4,
      isShatter ? 4.4 : 2.9,
      isShatter ? 0xffd644 : accent,
    );

    if (!this.reducedMotion) {
      this.shakeIntensity = Math.max(this.shakeIntensity, isShatter ? 0.56 : 0.24);
      this.postFx.spikeAberration(isShatter ? 0.016 : 0.0085);
      if (isShatter) {
        // 45ms heavy kinetic hit-stop micro-freeze on full module destruction
        this.hitStopRemaining = 0.045;
      }
    }

    if (isShatter && params.shatteredResonator) {
      const cells = getResonatorCells(params.shatteredResonator);
      const centers = cells.map((c) => board.worldPointForCell(c.row, c.col, 0.35));
      const shardColor = params.targetSide === 'enemy' ? 0xff4da6 : 0x2ef2ff;
      this.vfx.spawnShatterShards(centers, shardColor);
    }

    this.vfx.spawnComicPopup(world, params.popupText, params.popupTone);
  }

  playScanFx(targetSide: BoardSide, scan: EchoScanEntry): void {
    const board = targetSide === 'enemy' ? this.enemyBoard : this.selfBoard;
    const world = board.worldPointForCell(scan.row, scan.col, 0.25);
    world.x += TILE_STEP / 2;
    world.z += TILE_STEP / 2;
    this.vfx.spawnScanWave(world);
    for (let dr = 0; dr < 2; dr += 1) {
      for (let dc = 0; dc < 2; dc += 1) {
        board.bounceCell(scan.row + dr, scan.col + dc, 3.8, scan.count > 0 ? 0xffd644 : 0x2ef2ff);
      }
    }
    this.vfx.spawnComicPopup(world, `SCAN ${scan.label}`, 'scan');
  }

  private raycastBoards(clientX: number, clientY: number): { side: BoardSide; coord: GridCoord } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects([this.selfBoard.hitPlane, this.enemyBoard.hitPlane], false);
    const first = hits[0];
    if (!first) return null;
    const side = first.object.userData.side as BoardSide;
    const board = side === 'self' ? this.selfBoard : this.enemyBoard;
    const local = board.group.worldToLocal(first.point.clone());
    const coord = board.localToGrid(local);
    if (!coord) return null;
    return { side, coord };
  }

  private onPointerMove(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      this.parallaxTarget.set(THREE.MathUtils.clamp(nx, -1, 1), THREE.MathUtils.clamp(ny, -1, 1));
    }

    const overCanvas = e.target === this.renderer.domElement || this.isDraggingPlacement;
    if (!overCanvas) {
      if (this.lastHoveredKey !== '') {
        this.lastHoveredKey = '';
        this.latestHoverSide = null;
        this.latestHoverCoord = null;
        this.callbacks.onCellHover(null, null);
      }
      return;
    }

    const hit = this.raycastBoards(e.clientX, e.clientY);
    this.latestHoverSide = hit?.side ?? null;
    this.latestHoverCoord = hit?.coord ?? null;

    if (
      this.pointerDownPos &&
      this.pointerDownSide === 'self' &&
      this.pointerDownCoord &&
      !this.isDraggingPlacement
    ) {
      const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (moved >= 7) {
        this.isDraggingPlacement = this.callbacks.onPlacementDragStart(this.pointerDownCoord);
      }
    }

    const key = hit ? `${hit.side}:${hit.coord.row},${hit.coord.col}` : '';
    if (key !== this.lastHoveredKey) {
      this.lastHoveredKey = key;
      this.callbacks.onCellHover(hit?.side ?? null, hit?.coord ?? null);
    }
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const hit = this.raycastBoards(e.clientX, e.clientY);
    if (!hit) return;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.pointerDownSide = hit.side;
    this.pointerDownCoord = hit.coord;
    this.latestHoverSide = hit.side;
    this.latestHoverCoord = hit.coord;
  }

  private onPointerUp(e: PointerEvent): void {
    if (this.isDraggingPlacement) {
      const hit = this.raycastBoards(e.clientX, e.clientY);
      const dropCoord = hit?.side === 'self' ? hit.coord : null;
      this.isDraggingPlacement = false;
      this.externalDragging = false;
      this.pointerDownPos = null;
      this.pointerDownSide = null;
      this.pointerDownCoord = null;
      this.callbacks.onPlacementDragEnd(dropCoord);
      return;
    }

    if (e.button === 0 && this.pointerDownPos && this.pointerDownSide && this.pointerDownCoord) {
      const hit = this.raycastBoards(e.clientX, e.clientY);
      if (hit && hit.side === this.pointerDownSide) {
        this.callbacks.onCellClick(hit.side, hit.coord);
      }
    }

    if (this.externalDragging) {
      this.externalDragging = false;
      this.callbacks.onPlacementDragEnd(null);
    }
    this.pointerDownPos = null;
    this.pointerDownSide = null;
    this.pointerDownCoord = null;
  }

  private onPointerLeave(): void {
    if (this.isDraggingPlacement) return;
    this.lastHoveredKey = '';
    this.latestHoverSide = null;
    this.latestHoverCoord = null;
    this.callbacks.onCellHover(null, null);
  }

  private onContextMenu(e: MouseEvent): void {
    e.preventDefault();
    const hit = this.raycastBoards(e.clientX, e.clientY);
    if (hit) {
      this.callbacks.onCellRightClick(hit.side, hit.coord);
    } else if (this.latestHoverSide && this.latestHoverCoord) {
      this.callbacks.onCellRightClick(this.latestHoverSide, this.latestHoverCoord);
    }
  }

  private onDeviceOrientation(e: DeviceOrientationEvent): void {
    if (e.gamma === null || e.beta === null) return;
    const gx = THREE.MathUtils.clamp(e.gamma / 28, -1, 1);
    const by = THREE.MathUtils.clamp((e.beta - 42) / 28, -1, 1);
    this.parallaxTarget.set(gx, by);
  }

  private onResize(): void {
    this.width = Math.max(1, this.container.clientWidth);
    this.height = Math.max(1, this.container.clientHeight);
    const pr = Math.min(window.devicePixelRatio || 1, this.qualityProfile.pixelRatioCap);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.width, this.height);
    this.postFx.resize(this.width, this.height, pr);
  }

  private tick = (now: number): void => {
    this.rafId = requestAnimationFrame(this.tick);
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (this.hitStopRemaining > 0) {
      this.hitStopRemaining -= rawDt;
      this.postFx.render();
      return;
    }

    this.simTime += rawDt;
    this.layoutBoards(false);

    const desired = this.computeDesiredCamera();
    const parallaxStrength = this.reducedMotion ? 0 : this.focusMode === 'lobby' ? 1.15 : 0.72;
    this.parallaxCurrent.lerp(this.parallaxTarget, Math.min(1, rawDt * 4.2));
    desired.pos.x += this.parallaxCurrent.x * parallaxStrength * 1.45;
    desired.pos.y -= this.parallaxCurrent.y * parallaxStrength * 0.55;
    desired.pos.z += this.parallaxCurrent.y * parallaxStrength * 0.75;

    if (this.focusMode === 'lobby' && !this.reducedMotion) {
      desired.pos.x += Math.sin(this.simTime * 0.34) * 0.65;
      desired.pos.z += Math.cos(this.simTime * 0.27) * 0.45;
    }

    const follow = Math.min(1, rawDt * 5.2);
    this.camPosCurrent.lerp(desired.pos, follow);
    this.camLookCurrent.lerp(desired.look, follow);

    let shakeX = 0;
    let shakeY = 0;
    let shakeZ = 0;
    if (this.shakeIntensity > 0.004) {
      this.shakeIntensity *= Math.pow(0.015, rawDt);
      shakeX = (Math.random() - 0.5) * this.shakeIntensity * 1.6;
      shakeY = (Math.random() - 0.5) * this.shakeIntensity * 1.1;
      shakeZ = (Math.random() - 0.5) * this.shakeIntensity * 1.2;
    } else {
      this.shakeIntensity = 0;
    }

    this.camera.position.set(
      this.camPosCurrent.x + shakeX,
      this.camPosCurrent.y + shakeY,
      this.camPosCurrent.z + shakeZ,
    );
    this.camera.lookAt(this.camLookCurrent);

    this.environment.update(this.simTime, this.selfBoard.group.position, this.enemyBoard.group.position, this.reducedMotion);
    this.selfBoard.update(this.simTime, rawDt, this.reducedMotion);
    this.enemyBoard.update(this.simTime, rawDt, this.reducedMotion);
    this.vfx.update(rawDt, this.camera, this.width, this.height);
    this.postFx.update(this.simTime, rawDt);

    this.postFx.render();
  };

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('pointermove', this.handlePointerMoveBound);
    window.removeEventListener('pointerup', this.handlePointerUpBound);
    window.removeEventListener('deviceorientation', this.handleOrientationBound);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDownBound);
    dom.removeEventListener('pointerleave', this.handlePointerLeaveBound);
    dom.removeEventListener('contextmenu', this.handleContextMenuBound);
    this.selfBoard.dispose();
    this.enemyBoard.dispose();
    this.techMaps.dispose();
    this.environment.dispose();
    this.vfx.dispose();
    this.postFx.dispose();
    this.renderer.dispose();
    dom.remove();
  }
}
