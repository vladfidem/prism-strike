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
import {
  CameraRig,
  ZOOM_STEP,
  type CameraFocusMode,
  type TurnFocusSide,
} from './camera-rig';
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

export type { CameraFocusMode, TurnFocusSide };

export interface ArenaCallbacks {
  onCellHover: (side: BoardSide | null, coord: GridCoord | null) => void;
  onCellClick: (side: BoardSide, coord: GridCoord) => void;
  onCellRightClick: (side: BoardSide, coord: GridCoord) => void;
  onPlacementDragStart: (coord: GridCoord) => boolean;
  onPlacementDragEnd: (coord: GridCoord | null) => void;
  onZoomChange?: (zoom: number) => void;
}

export class ArenaScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly cameraRig: CameraRig;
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
  private readonly scratchSelfTarget = new THREE.Vector3();
  private readonly scratchEnemyTarget = new THREE.Vector3();

  private width: number;
  private height: number;
  private reducedMotion = false;
  private rafId = 0;
  private contextLost = false;
  private lastTime = 0;
  private simTime = 0;
  private hitStopRemaining = 0;
  private lastHoveredKey = '';

  // Single-pointer & 2-finger pinch tracking
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist: number | null = null;
  private pinchStartZoom = 1;
  private isPinching = false;

  private pointerDownPos: { x: number; y: number } | null = null;
  private pointerDownSide: BoardSide | null = null;
  private pointerDownCoord: GridCoord | null = null;
  private isDraggingPlacement = false;
  private externalDragging = false;
  private latestHoverSide: BoardSide | null = null;
  private latestHoverCoord: GridCoord | null = null;

  private readonly resizeObserver: ResizeObserver | null;
  private readonly handleResizeBound: () => void;
  private readonly handleVisibilityBound: () => void;
  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerDownBound: (e: PointerEvent) => void;
  private readonly handlePointerUpBound: (e: PointerEvent) => void;
  private readonly handlePointerCancelBound: (e: PointerEvent) => void;
  private readonly handlePointerLeaveBound: () => void;
  private readonly handleWheelBound: (e: WheelEvent) => void;
  private readonly handleContextMenuBound: (e: MouseEvent) => void;
  private readonly handleOrientationBound: (e: DeviceOrientationEvent) => void;
  private readonly handleContextLostBound: (e: Event) => void;
  private readonly handleContextRestoredBound: () => void;

  constructor(
    private readonly container: HTMLElement,
    popupContainer: HTMLElement,
    private readonly callbacks: ArenaCallbacks,
    captions: { self: string; enemy: string },
  ) {
    const initialSize = this.measureContainer();
    this.width = initialSize.w;
    this.height = initialSize.h;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    this.qualityPreset = loadQualityPreset();
    this.qualityProfile = resolveQualityProfile(this.qualityPreset);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060914);
    this.scene.fog = new THREE.FogExp2(0x060914, 0.0135);

    this.camera = new THREE.PerspectiveCamera(36, this.width / this.height, 0.5, 160);
    this.cameraRig = new CameraRig(this.width, this.height, 36);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    const initialPr = Math.min(window.devicePixelRatio || 1, this.qualityProfile.pixelRatioCap);
    this.renderer.setPixelRatio(initialPr);
    this.renderer.setSize(this.width, this.height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.03;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    // Rich cool-indigo / cyan / magenta studio tabletop lighting paired with procedural IBL
    this.scene.add(new THREE.AmbientLight(0x88a8ec, 0.5));
    this.scene.add(new THREE.HemisphereLight(0x7be0ff, 0x260c30, 0.54));

    const keyLight = new THREE.DirectionalLight(0xf0f7ff, 1.25);
    keyLight.position.set(4, 26, 16);
    this.scene.add(keyLight);

    const cyanRim = new THREE.PointLight(0x2ef2ff, 16, 34, 1.4);
    cyanRim.position.set(-10.2, 6.8, 7.2);
    this.scene.add(cyanRim);

    const magentaRim = new THREE.PointLight(0xff2d8d, 22, 38, 1.3);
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

    this.cameraRig.snapToDesired();
    this.camera.position.copy(this.cameraRig.posCurrent);
    this.camera.lookAt(this.cameraRig.lookCurrent);

    this.showLobbyShowcase();

    this.handleResizeBound = this.onResize.bind(this);
    this.handleVisibilityBound = this.onVisibilityOrPageShow.bind(this);
    this.handlePointerMoveBound = this.onPointerMove.bind(this);
    this.handlePointerDownBound = this.onPointerDown.bind(this);
    this.handlePointerUpBound = this.onPointerUp.bind(this);
    this.handlePointerCancelBound = this.onPointerCancel.bind(this);
    this.handlePointerLeaveBound = this.onPointerLeave.bind(this);
    this.handleWheelBound = this.onWheel.bind(this);
    this.handleContextMenuBound = this.onContextMenu.bind(this);
    this.handleOrientationBound = this.onDeviceOrientation.bind(this);
    this.handleContextLostBound = this.onContextLost.bind(this);
    this.handleContextRestoredBound = this.onContextRestored.bind(this);

    const dom = this.renderer.domElement;
    window.addEventListener('resize', this.handleResizeBound);
    window.addEventListener('orientationchange', this.handleResizeBound);
    window.addEventListener('pageshow', this.handleVisibilityBound);
    document.addEventListener('visibilitychange', this.handleVisibilityBound);
    window.visualViewport?.addEventListener('resize', this.handleResizeBound);
    window.visualViewport?.addEventListener('scroll', this.handleResizeBound);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.onResize());
      this.resizeObserver.observe(this.container);
    } else {
      this.resizeObserver = null;
    }

    window.addEventListener('pointermove', this.handlePointerMoveBound);
    window.addEventListener('pointerup', this.handlePointerUpBound);
    window.addEventListener('pointercancel', this.handlePointerCancelBound);
    window.addEventListener('deviceorientation', this.handleOrientationBound);
    dom.addEventListener('pointerdown', this.handlePointerDownBound);
    dom.addEventListener('pointerleave', this.handlePointerLeaveBound);
    dom.addEventListener('wheel', this.handleWheelBound, { passive: false });
    dom.addEventListener('contextmenu', this.handleContextMenuBound);
    dom.addEventListener('webglcontextlost', this.handleContextLostBound, false);
    dom.addEventListener('webglcontextrestored', this.handleContextRestoredBound, false);

    // Ensure late layout settle on iOS Safari doesn't leave stale dimensions
    requestAnimationFrame(() => this.onResize());

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  private measureContainer(): { w: number; h: number } {
    const rect = this.container.getBoundingClientRect();
    const vv = window.visualViewport;
    const rawW = rect.width || this.container.clientWidth || vv?.width || window.innerWidth || 1;
    const rawH = rect.height || this.container.clientHeight || vv?.height || window.innerHeight || 1;
    return {
      w: Math.max(1, Math.round(rawW)),
      h: Math.max(1, Math.round(rawH)),
    };
  }

  private layoutBoards(instant = false): void {
    this.cameraRig.getBoardTargets(this.scratchSelfTarget, this.scratchEnemyTarget);
    if (instant) {
      this.selfBoard.group.position.copy(this.scratchSelfTarget);
      this.enemyBoard.group.position.copy(this.scratchEnemyTarget);
    } else {
      this.selfBoard.group.position.lerp(this.scratchSelfTarget, 0.14);
      this.enemyBoard.group.position.lerp(this.scratchEnemyTarget, 0.14);
    }
  }

  setFocusMode(mode: CameraFocusMode): void {
    const prevZoom = this.cameraRig.getTargetZoom();
    this.cameraRig.setFocusMode(mode);
    const nextZoom = this.cameraRig.getTargetZoom();
    if (nextZoom !== prevZoom) {
      this.callbacks.onZoomChange?.(nextZoom);
    }
  }

  setTurnFocus(side: TurnFocusSide): void {
    this.cameraRig.setTurnFocus(side);
  }

  getZoom(): number {
    return this.cameraRig.getTargetZoom();
  }

  zoomIn(): number {
    const next = this.cameraRig.adjustZoom(ZOOM_STEP);
    this.callbacks.onZoomChange?.(next);
    return next;
  }

  zoomOut(): number {
    const next = this.cameraRig.adjustZoom(-ZOOM_STEP);
    this.callbacks.onZoomChange?.(next);
    return next;
  }

  resetZoom(): number {
    const next = this.cameraRig.resetZoom();
    this.callbacks.onZoomChange?.(next);
    return next;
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

    // Smoothly shift camera toward the active board (enemy when attacking, self when defending)
    this.cameraRig.setTurnFocus(params.isSelfTurn ? 'enemy' : 'self');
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
    this.cameraRig.setTurnFocus(params.targetSide);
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
      this.cameraRig.addShake(isShatter ? 0.56 : 0.24);
      this.postFx.spikeAberration(isShatter ? 0.016 : 0.0085);
      if (isShatter) {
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

  playScanFx(targetSide: BoardSide, scan: EchoScanEntry, popupText?: string): void {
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
    this.vfx.spawnComicPopup(world, popupText ?? `SCAN ${scan.label}`, 'scan');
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

  private pinchDistance(): number | null {
    if (this.activePointers.size < 2) return null;
    const iter = this.activePointers.values();
    const a = iter.next().value;
    const b = iter.next().value;
    if (!a || !b) return null;
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private cancelSinglePointerAction(): void {
    if (this.isDraggingPlacement || this.externalDragging) {
      this.isDraggingPlacement = false;
      this.externalDragging = false;
      this.callbacks.onPlacementDragEnd(null);
    }
    this.pointerDownPos = null;
    this.pointerDownSide = null;
    this.pointerDownCoord = null;
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.isPinching && this.pinchStartDist !== null) {
        const currentDist = this.pinchDistance();
        if (currentDist && this.pinchStartDist > 8) {
          const ratio = currentDist / this.pinchStartDist;
          const next = this.cameraRig.setZoom(this.pinchStartZoom * ratio);
          this.callbacks.onZoomChange?.(next);
        }
        return;
      }
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      this.cameraRig.setParallaxTarget(nx, ny);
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
    if (e.pointerType === 'touch') {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.activePointers.size >= 2) {
        this.isPinching = true;
        this.pinchStartDist = this.pinchDistance();
        this.pinchStartZoom = this.cameraRig.getTargetZoom();
        this.cancelSinglePointerAction();
        return;
      }
    }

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
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.delete(e.pointerId);
      if (this.isPinching) {
        if (this.activePointers.size < 2) {
          this.pinchStartDist = null;
          if (this.activePointers.size === 0) {
            this.isPinching = false;
          }
        }
        return;
      }
    }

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

  private onPointerCancel(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size === 0) {
      this.isPinching = false;
      this.pinchStartDist = null;
    }
    this.cancelSinglePointerAction();
  }

  private onPointerLeave(): void {
    if (this.isDraggingPlacement) return;
    this.lastHoveredKey = '';
    this.latestHoverSide = null;
    this.latestHoverCoord = null;
    this.callbacks.onCellHover(null, null);
  }

  private onWheel(e: WheelEvent): void {
    if (!this.cameraRig.canZoom()) return;
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.08 : -0.08;
    const next = this.cameraRig.adjustZoom(step);
    this.callbacks.onZoomChange?.(next);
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
    this.cameraRig.setParallaxTarget(gx, by);
  }

  private syncVisualViewportVars(): void {
    const vv = window.visualViewport;
    const docStyle = document.documentElement.style;
    if (vv) {
      docStyle.setProperty('--vv-height', `${Math.round(vv.height)}px`);
      docStyle.setProperty('--vv-top', `${Math.max(0, Math.round(vv.offsetTop))}px`);
    } else {
      docStyle.setProperty('--vv-height', `${window.innerHeight}px`);
      docStyle.setProperty('--vv-top', '0px');
    }
  }

  private onResize(): void {
    this.syncVisualViewportVars();
    const { w, h } = this.measureContainer();
    if (!this.cameraRig.setViewport(w, h)) return;
    this.width = w;
    this.height = h;
    const pr = Math.min(window.devicePixelRatio || 1, this.qualityProfile.pixelRatioCap);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.width, this.height);
    this.postFx.resize(this.width, this.height, pr);

    // Prevent iOS Safari virtual keyboard from leaving the page scrolled off the fixed stage
    if (window.scrollY !== 0 || window.scrollX !== 0) {
      window.scrollTo(0, 0);
    }
  }

  private onVisibilityOrPageShow(): void {
    if (document.visibilityState === 'visible') {
      this.onResize();
      this.lastTime = performance.now();
      if (!this.contextLost && this.rafId === 0) {
        this.rafId = requestAnimationFrame(this.tick);
      }
    }
  }

  private onContextLost(e: Event): void {
    e.preventDefault();
    this.contextLost = true;
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private onContextRestored(): void {
    this.contextLost = false;
    const { w, h } = this.measureContainer();
    this.width = w;
    this.height = h;
    const pr = Math.min(window.devicePixelRatio || 1, this.qualityProfile.pixelRatioCap);
    this.environment.rebuildEnvMap(this.renderer);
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
    this.onResize();
    this.lastTime = performance.now();
    if (this.rafId === 0) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  private tick = (now: number): void => {
    if (this.contextLost) {
      this.rafId = 0;
      return;
    }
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
    this.cameraRig.update(this.camera, this.simTime, rawDt, this.reducedMotion);

    this.environment.update(
      this.simTime,
      this.selfBoard.group.position,
      this.enemyBoard.group.position,
      this.reducedMotion,
    );
    this.selfBoard.update(this.simTime, rawDt, this.reducedMotion);
    this.enemyBoard.update(this.simTime, rawDt, this.reducedMotion);
    this.vfx.update(rawDt, this.camera, this.width, this.height);
    this.postFx.update(this.simTime, rawDt);

    this.postFx.render();
  };

  dispose(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('orientationchange', this.handleResizeBound);
    window.removeEventListener('pageshow', this.handleVisibilityBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityBound);
    window.visualViewport?.removeEventListener('resize', this.handleResizeBound);
    window.visualViewport?.removeEventListener('scroll', this.handleResizeBound);
    window.removeEventListener('pointermove', this.handlePointerMoveBound);
    window.removeEventListener('pointerup', this.handlePointerUpBound);
    window.removeEventListener('pointercancel', this.handlePointerCancelBound);
    window.removeEventListener('deviceorientation', this.handleOrientationBound);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDownBound);
    dom.removeEventListener('pointerleave', this.handlePointerLeaveBound);
    dom.removeEventListener('wheel', this.handleWheelBound);
    dom.removeEventListener('contextmenu', this.handleContextMenuBound);
    dom.removeEventListener('webglcontextlost', this.handleContextLostBound);
    dom.removeEventListener('webglcontextrestored', this.handleContextRestoredBound);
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
