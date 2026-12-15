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
import { ARENA_THEMES, type ArenaThemeSpec } from '../game/progression';
import { BoardView, type BoardSide, type TargetTool } from './board-view';
import {
  CameraRig,
  GyroParallaxFilter,
  ZOOM_STEP,
  loadCameraViewMode,
  saveCameraViewMode,
  type CameraFocusMode,
  type CameraViewMode,
  type TurnFocusSide,
} from './camera-rig';
import { createArenaEnvironment, type ArenaEnvironment } from './environment';
import { releaseSceneResources } from './context-resources';
import { DragCarrier } from './drag-carrier';
import { setNeonTubeViewportHeight } from './neon-tube';
import { setResonatorThemeColors } from './resonator-meshes';
import { FramePacer } from './frame-pacer';
import { PerfMonitor, type PerfMetricsInput } from './perf-monitor';
import { createPostFxRig, type PostFxRig } from './post-fx';
import {
  loadQualityPreset,
  resolveQualityProfile,
  saveQualityPreset,
  type QualityPreset,
  type ResolvedQualityProfile,
} from './quality';
import { ResolutionGovernor } from './resolution-governor';
import { TILE_STEP, orientationToYaw } from './resonator-meshes';
import { warmArenaShaders } from './shader-warmup';
import { PlacementTray } from './placement-tray';
import { getCachedScanBadgeTextures, prewarmScanBadgeTextures, reuploadScanBadgeTextures } from './textures';
import { ArenaVfx, type PopupTone } from './vfx';

export type { CameraFocusMode, CameraViewMode, TurnFocusSide };

export interface PlacementDragStartSpec {
  id: string;
  type: ResonatorType;
  size: number;
  orientation: Orientation;
  source: 'tray' | 'board';
  origin?: PlacedResonator | null;
}

export type PlacementDragEndSpec =
  | { outcome: 'placed'; resonator: PlacedResonator }
  | { outcome: 'return-tray'; slotId: string }
  | { outcome: 'return-board'; resonator: PlacedResonator }
  | { outcome: 'cancel' };

export interface ArenaCallbacks {
  onCellHover: (side: BoardSide | null, coord: GridCoord | null) => void;
  onCellClick: (side: BoardSide, coord: GridCoord, pointerType: string) => void;
  onCellRightClick: (side: BoardSide, coord: GridCoord) => void;
  onPlacementDragStart: (coord: GridCoord) => boolean;
  onPlacementDragEnd: (coord: GridCoord | null) => void;
  onPlacementDragRotate?: () => void;
  onTraySelect?: (type: ResonatorType, slotId: string) => void;
  onTrayDragStart?: (type: ResonatorType, slotId: string) => void;
  onZoomChange?: (zoom: number) => void;
}

export class ArenaScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly cameraRig: CameraRig;
  private postFx: PostFxRig;
  private readonly environment: ArenaEnvironment;
  private readonly selfBoard: BoardView;
  private readonly enemyBoard: BoardView;
  private readonly placementTray: PlacementTray;
  private readonly dragCarrier: DragCarrier;
  private readonly vfx: ArenaVfx;
  private readonly perfMonitor: PerfMonitor;
  private readonly pacer = new FramePacer();
  private readonly governor: ResolutionGovernor;
  private readonly gyroFilter = new GyroParallaxFilter();
  private readonly scratchBufferSize = new THREE.Vector2();
  private readonly releaseScanBadgePrewarm: () => void;
  private disposed = false;

  private qualityPreset: QualityPreset;
  private qualityProfile: ResolvedQualityProfile;
  private focusMode: CameraFocusMode = 'lobby';
  private currentDpr: number;
  private lastNativeDpr: number;
  private lastVvHeight = -1;
  private lastVvTop = -1;
  private resizeDebounceTimer: number | null = null;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.68);
  private readonly scratchSelfTarget = new THREE.Vector3();
  private readonly scratchEnemyTarget = new THREE.Vector3();
  private readonly scratchTrayTarget = new THREE.Vector3();
  private readonly scratchDragPoint = new THREE.Vector3();
  private readonly scratchStartWorld = new THREE.Vector3();
  private readonly scratchSnapWorld = new THREE.Vector3();
  private readonly scratchCarrierPose = new THREE.Vector3();
  private readonly pendingTimers = new Set<number>();

  private width: number;
  private height: number;
  private reducedMotion = false;
  private activeTheme: ArenaThemeSpec = ARENA_THEMES[0]!;
  private rafId = 0;
  private contextLost = false;
  private renderPaused = false;
  private renderPauseRequested = false;
  private pauseDelayTimer: number | null = null;
  private pauseFramesRemaining = 0;
  private lastTime = 0;
  private simTime = 0;
  private hitStopRemaining = 0;
  private lastHoveredKey = '';

  // Single-pointer pan & 2-finger pinch-pan tracking
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist: number | null = null;
  private pinchStartZoom = 1;
  private pinchLastMid: { x: number; y: number } | null = null;
  private isPinching = false;

  private isPanning = false;
  private panPointerId: number | null = null;
  private lastPanPos: { x: number; y: number } | null = null;

  private pointerDownPos: { x: number; y: number } | null = null;
  private pointerDownSide: BoardSide | null = null;
  private pointerDownCoord: GridCoord | null = null;
  private pointerDownTraySlot: { id: string; type: ResonatorType } | null = null;
  private isDraggingPlacement = false;
  private externalDragging = false;
  private lastPointerClient: { x: number; y: number } | null = null;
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
    captions: { tray?: string },
  ) {
    const initialSize = this.measureContainer();
    this.width = initialSize.w;
    this.height = initialSize.h;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    this.qualityPreset = loadQualityPreset();
    this.lastNativeDpr = window.devicePixelRatio || 1;
    this.qualityProfile = resolveQualityProfile(this.qualityPreset, {
      viewportWidth: this.width,
      viewportHeight: this.height,
      devicePixelRatio: this.lastNativeDpr,
    });
    this.governor = new ResolutionGovernor({
      floor: this.qualityProfile.dprFloor,
      ceiling: this.qualityProfile.dprCeiling,
      start: this.qualityProfile.dprStart,
      enabled: this.qualityProfile.adaptive,
    });
    this.currentDpr = this.governor.getCurrentDpr();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05030c);
    this.scene.fog = new THREE.FogExp2(0x05030c, 0.0145);

    this.camera = new THREE.PerspectiveCamera(36, this.width / this.height, 0.5, 180);
    this.cameraRig = new CameraRig(this.width, this.height, 36);
    this.cameraRig.setViewMode(loadCameraViewMode());

    // antialias: false because PostFxRig renders into a dedicated hardware-MSAA offscreen target
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    // CSS sizes the canvas. Set all drawing-buffer dimensions together to avoid two reallocations.
    this.renderer.setDrawingBufferSize(this.width, this.height, this.currentDpr);
    setNeonTubeViewportHeight(this.height * this.currentDpr);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    // Clean, lightweight lighting paired with procedural neon studio IBL + pre-allocated VFX flash pool
    this.scene.add(new THREE.HemisphereLight(0x8892ff, 0x0b0218, 0.72));

    const keyLight = new THREE.DirectionalLight(0xd8e8ff, 1.22);
    keyLight.position.set(-6, 18, 12);
    this.scene.add(keyLight);

    // Procedural neon IBL environment, anti-aliased GLSL horizon grid, and drifting luminous dust
    this.environment = createArenaEnvironment(this.renderer, this.scene, this.qualityProfile);

    const maxAniso = Math.min(this.qualityProfile.maxAnisotropy, this.renderer.capabilities.getMaxAnisotropy());

    // Dual floating matrices + physical 3D placement staging tray + lifted 3D drag carrier
    this.selfBoard = new BoardView('self', maxAniso);
    this.enemyBoard = new BoardView('enemy', maxAniso);
    this.placementTray = new PlacementTray(captions.tray ?? 'RESONATORS', maxAniso);
    this.dragCarrier = new DragCarrier();
    this.releaseScanBadgePrewarm = prewarmScanBadgeTextures(maxAniso, this.renderer);
    this.scene.add(this.selfBoard.group, this.enemyBoard.group, this.placementTray.group, this.dragCarrier.group);
    this.layoutBoards(true);

    this.vfx = new ArenaVfx(this.scene, popupContainer, this.qualityProfile.maxFlashLights);
    this.vfx.setMaxShards(this.qualityProfile.maxShards);
    this.perfMonitor = new PerfMonitor();
    if (this.perfMonitor.enabled) {
      this.renderer.info.autoReset = false;
    }
    this.postFx = createPostFxRig(
      this.renderer,
      this.scene,
      this.camera,
      this.width,
      this.height,
      this.currentDpr,
      this.qualityProfile,
    );
    this.syncVisualViewportVars();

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

    window.addEventListener('pointerdown', this.wake, true);
    window.addEventListener('keydown', this.wake, true);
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

    requestAnimationFrame(() => {
      this.onResize();
      if (!this.disposed && !this.contextLost) {
        void warmArenaShaders(this.renderer, this.scene, this.camera, () => this.disposed || this.contextLost);
      }
    });

    this.resumeRendering();
  }

  private readonly wake = (): void => {
    this.pacer.wake(performance.now());
  };

  private resumeRendering(): void {
    if (this.disposed || this.contextLost || this.renderPaused || document.hidden) return;
    this.governor.notifyResize();
    this.perfMonitor.reset();
    this.wake();
    this.lastTime = 0;
    if (this.rafId === 0) this.rafId = requestAnimationFrame(this.tick);
  }

  private scheduleTimer(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      this.pendingTimers.delete(id);
      fn();
    }, ms);
    this.pendingTimers.add(id);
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
    this.cameraRig.getTrayTarget(this.scratchTrayTarget);
    const showSelf = this.focusMode === 'quick-battle' ? 0 : 1;
    const showEnemy = this.focusMode === 'placement' ? 0 : 1;
    const showTray = this.focusMode === 'placement' ? 1 : 0;
    this.selfBoard.setLayoutTarget(this.scratchSelfTarget, showSelf, instant);
    this.enemyBoard.setLayoutTarget(this.scratchEnemyTarget, showEnemy, instant);
    this.placementTray.setLayoutTarget(this.scratchTrayTarget, showTray, instant);
  }

  setFocusMode(mode: CameraFocusMode): void {
    this.wake();
    this.focusMode = mode;
    if (mode !== 'placement') {
      this.cancelPlacementDrag();
    }
    const prevZoom = this.cameraRig.getTargetZoom();
    this.cameraRig.setFocusMode(mode);
    this.layoutBoards(false);
    const nextZoom = this.cameraRig.getTargetZoom();
    if (nextZoom !== prevZoom) {
      this.callbacks.onZoomChange?.(nextZoom);
    }
  }

  setTurnFocus(side: TurnFocusSide): void {
    this.wake();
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

  panBy(dxWorld: number, dzWorld: number): void {
    this.cameraRig.adjustPan(dxWorld, dzWorld);
  }

  resetPan(): void {
    this.cameraRig.resetPan();
  }

  getCameraViewMode(): CameraViewMode {
    return this.cameraRig.getViewMode();
  }

  setCameraViewMode(mode: CameraViewMode): CameraViewMode {
    this.wake();
    this.cameraRig.setViewMode(mode);
    saveCameraViewMode(mode);
    return mode;
  }

  toggleCameraViewMode(): CameraViewMode {
    this.wake();
    const next = this.cameraRig.toggleViewMode();
    saveCameraViewMode(next);
    return next;
  }

  getQualityPreset(): QualityPreset {
    return this.qualityPreset;
  }

  setQualityPreset(preset: QualityPreset): void {
    if (preset === this.qualityPreset) return;
    this.wake();
    this.perfMonitor.reset();
    this.qualityPreset = preset;
    saveQualityPreset(preset);
    if (this.contextLost) return; // The restore handler applies the latest preset.
    this.lastNativeDpr = window.devicePixelRatio || 1;
    this.qualityProfile = resolveQualityProfile(preset, {
      viewportWidth: this.width,
      viewportHeight: this.height,
      devicePixelRatio: this.lastNativeDpr,
    });
    const pr = this.governor.reconfigure({
      floor: this.qualityProfile.dprFloor,
      ceiling: this.qualityProfile.dprCeiling,
      start: this.qualityProfile.dprStart,
      enabled: this.qualityProfile.adaptive,
    });
    this.currentDpr = pr;
    this.renderer.setDrawingBufferSize(this.width, this.height, pr);
    setNeonTubeViewportHeight(this.height * pr);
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

  setTrayCaption(trayCaption: string): void {
    this.placementTray.setCaption(trayCaption);
  }

  /**
   * Pauses or resumes the 3D render loop when an opaque full-screen curtain covers the canvas.
   * When pausing with a delay (e.g. handoff shutter drop), renders clean frames until the delay
   * finishes plus one final flush frame so the previous board state can never leak underneath.
   */
  setRenderPaused(paused: boolean, delayMs = 0): void {
    if (!paused) {
      if (this.pauseDelayTimer !== null) {
        window.clearTimeout(this.pauseDelayTimer);
        this.pauseDelayTimer = null;
      }
      this.renderPauseRequested = false;
      this.pauseFramesRemaining = 0;
      if (this.renderPaused) {
        this.renderPaused = false;
        this.onResize();
        this.resumeRendering();
      }
      return;
    }

    if (this.renderPaused || this.renderPauseRequested) return;
    this.renderPauseRequested = true;
    if (delayMs > 0) {
      this.pauseDelayTimer = window.setTimeout(() => {
        this.pauseDelayTimer = null;
        if (!this.renderPauseRequested || this.disposed) return;
        this.pauseFramesRemaining = 1;
      }, delayMs);
    } else {
      this.pauseFramesRemaining = 1;
    }
  }

  setPlacementSelectedType(type: ResonatorType | null, slotId: string | null = null): void {
    this.placementTray.setSelectedType(type, slotId);
  }

  flashVictory(): void {
    this.wake();
    if (!this.reducedMotion) {
      this.postFx.flashScreen(0.32);
      this.cameraRig.addShake(0.42);
    }
  }

  showLobbyShowcase(): void {
    let seed = 1337;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const leftFleet = generateRandomFleet(rng);
    const rightFleet = generateRandomFleet(rng);
    const leftShots: Record<string, ShotMark> = { '1,4': 'miss', '6,2': 'miss', '7,7': 'miss' };
    const rightShots: Record<string, ShotMark> = { '2,5': 'miss', '5,6': 'hit', '8,3': 'miss' };
    this.selfBoard.syncResonators(leftFleet, new Set(), 'cyan', true, leftShots);
    this.selfBoard.syncShatteredHolograms([], this.activeTheme.primaryHex);
    this.selfBoard.syncShots(leftShots, true);
    this.selfBoard.syncScans([]);
    this.selfBoard.setCloaked(false);
    this.selfBoard.setGhostCursor(null);
    this.selfBoard.setPlacementPreview(null);
    this.selfBoard.setActiveEmphasis(true);

    this.enemyBoard.syncResonators(rightFleet, new Set(), 'magenta', true, rightShots);
    this.enemyBoard.syncShatteredHolograms([], this.activeTheme.secondaryHex);
    this.enemyBoard.syncShots(rightShots, true);
    this.enemyBoard.syncScans([{ row: 4, col: 5, count: 2, label: '2+' }]);
    this.enemyBoard.setCloaked(false);
    this.enemyBoard.setActiveEmphasis(true);
    this.vfx.clearPopups();
  }

  setTheme(theme: ArenaThemeSpec): void {
    this.activeTheme = theme;
    this.environment.setThemeColors(theme.primaryHex, theme.secondaryHex, theme.bgHex);
    this.selfBoard.setAccentColor(theme.primaryHex, theme.secondaryHex);
    this.enemyBoard.setAccentColor(theme.secondaryHex, theme.primaryHex);
    this.placementTray.setAccentColor(theme.primaryHex);
    this.dragCarrier.setAccentColor(theme.primaryHex);
    setResonatorThemeColors(theme.primaryHex, theme.secondaryHex);
    this.wake();
  }

  syncPlacementBoard(resonators: PlacedResonator[], instant = false, draggingId: string | null = null): void {
    this.selfBoard.syncResonators(resonators, new Set(), 'cyan', instant);
    this.selfBoard.syncShatteredHolograms([], this.activeTheme.primaryHex);
    this.selfBoard.syncShots({}, true);
    this.selfBoard.syncScans([]);
    this.selfBoard.setCloaked(false);
    this.selfBoard.setGhostCursor(null);
    this.selfBoard.setActiveEmphasis(true);
    this.placementTray.syncPlacedFleet(resonators, draggingId);

    this.enemyBoard.syncResonators([], new Set(), 'magenta', true);
    this.enemyBoard.syncShatteredHolograms([], this.activeTheme.secondaryHex);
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
    this.wake();
    const imm = Boolean(params.immediate);
    this.selfBoard.setPlacementPreview(null);
    this.selfBoard.syncResonators(
      params.selfResonators,
      new Set(params.selfShattered.map((r) => r.id)),
      'cyan',
      imm,
      params.selfShots,
    );
    this.selfBoard.syncShatteredHolograms(params.selfShattered, 0xff3355);
    this.selfBoard.syncShots(params.selfShots, imm);
    this.selfBoard.syncScans(params.selfScans);
    this.selfBoard.setCloaked(params.selfCloaked);
    this.selfBoard.setActiveEmphasis(!params.isSelfTurn);

    this.enemyBoard.syncResonators(
      params.enemyResonators,
      new Set(params.enemyShattered.map((r) => r.id)),
      'magenta',
      imm,
      params.enemyShots,
    );
    this.enemyBoard.syncShatteredHolograms(params.enemyShattered, this.activeTheme.secondaryHex);
    this.enemyBoard.syncShots(params.enemyShots, imm);
    this.enemyBoard.syncScans(params.enemyScans);
    this.enemyBoard.setActiveEmphasis(params.isSelfTurn);

    if (imm) {
      this.selfBoard.resetTransientFx();
      this.enemyBoard.resetTransientFx();
    }

    this.cameraRig.setTurnFocus(params.isSelfTurn ? 'enemy' : 'self');
  }

  setPlacementPreview(
    spec: { type: ResonatorType; size: number; row: number; col: number; orientation: Orientation; valid: boolean } | null,
    didRotate = false,
    hideMesh = false,
  ): void {
    this.selfBoard.setPlacementPreview(spec, didRotate, hideMesh);
    if (this.dragCarrier.isDragging()) {
      if (spec) {
        this.selfBoard.getResonatorWorldPosition(spec, this.scratchSnapWorld, 0);
        this.dragCarrier.setBoardSnap(
          {
            worldPos: this.scratchSnapWorld,
            orientation: spec.orientation,
            valid: spec.valid,
          },
          didRotate,
        );
      } else {
        this.dragCarrier.setBoardSnap(null);
      }
    }
  }

  triggerSelfResonatorReject(id: string): void {
    this.selfBoard.triggerResonatorReject(id);
  }

  pulsePlacementCells(cells: GridCoord[]): void {
    for (const c of cells) {
      this.selfBoard.bounceCell(c.row, c.col, -3.2, this.activeTheme.primaryHex);
    }
    const mid = cells[Math.floor(cells.length / 2)];
    if (mid) {
      this.selfBoard.applyWaveImpulse(mid.row, mid.col, 2.2, 2.8, this.activeTheme.primaryHex);
    }
  }

  setEnemyTargetHover(coord: GridCoord | null, tool: TargetTool): void {
    this.enemyBoard.setTargetHover(coord, tool);
  }

  clearHovers(): void {
    this.selfBoard.clearHighlights();
    this.enemyBoard.clearHighlights();
  }

  setOpponentGhostCursor(coord: GridCoord | null, size = 1): void {
    this.wake();
    this.selfBoard.setGhostCursor(coord, size);
  }

  beginPlacementDrag(spec: PlacementDragStartSpec): void {
    this.placementTray.setReturningSlot(null, false);
    this.externalDragging = true;
    this.isDraggingPlacement = true;

    let startYaw = 0;
    let hasStart = false;
    if (spec.source === 'board' && spec.origin) {
      this.selfBoard.getResonatorWorldPosition(spec.origin, this.scratchStartWorld, 0);
      startYaw = orientationToYaw(spec.origin.orientation);
      hasStart = true;
    } else {
      hasStart = this.placementTray.getSlotWorldPosition(spec.id, this.scratchStartWorld);
      startYaw = 0;
    }

    let initialTarget: THREE.Vector3 | null = null;
    if (this.lastPointerClient && this.raycastDragPlane(this.lastPointerClient.x, this.lastPointerClient.y, this.scratchDragPoint)) {
      initialTarget = this.scratchDragPoint;
    }
    if (!hasStart) {
      if (initialTarget) {
        this.scratchStartWorld.set(initialTarget.x, 0, initialTarget.z);
      } else {
        this.scratchStartWorld.set(0, 0, 0);
      }
    }

    this.dragCarrier.start({
      id: spec.id,
      type: spec.type,
      size: spec.size,
      orientation: spec.orientation,
      startWorldPos: this.scratchStartWorld,
      startYaw,
      initialTargetWorldPos: initialTarget,
    });
  }

  updatePlacementDragOrientation(orientation: Orientation): void {
    this.dragCarrier.setOrientation(orientation, true);
  }

  endPlacementDrag(spec: PlacementDragEndSpec): void {
    if (spec.outcome === 'return-tray') {
      if (
        this.dragCarrier.isDragging() &&
        this.placementTray.getSlotWorldPosition(spec.slotId, this.scratchStartWorld)
      ) {
        this.placementTray.setReturningSlot(spec.slotId, false);
        this.dragCarrier.startReturnToTray(spec.slotId, this.scratchStartWorld);
      } else {
        this.dragCarrier.clear();
        this.placementTray.setReturningSlot(null, false);
      }
      return;
    }

    const pose = this.dragCarrier.getCurrentPose(this.scratchCarrierPose);
    this.dragCarrier.clear();
    this.placementTray.setReturningSlot(null, false);

    if (pose.active && (spec.outcome === 'placed' || spec.outcome === 'return-board')) {
      this.selfBoard.seedResonatorPose(spec.resonator.id, this.scratchCarrierPose, pose.yaw);
    }
  }

  cancelPlacementDrag(): void {
    this.dragCarrier.clear();
    this.placementTray.setReturningSlot(null, false);
  }

  /** Pre-builds shattered hologram geometry before projectile impact to keep destruction frames smooth. */
  prepareShatterHologram(targetSide: BoardSide, resonator: PlacedResonator): void {
    const board = targetSide === 'enemy' ? this.enemyBoard : this.selfBoard;
    const colorHex = targetSide === 'enemy' ? this.activeTheme.secondaryHex : 0xff3355;
    board.prepareHologram(resonator, colorHex);
  }

  launchShot(params: {
    targetSide: BoardSide;
    row: number;
    col: number;
    color?: number;
    onImpact: () => void;
    originCell?: GridCoord;
  }): void {
    this.cameraRig.setTurnFocus(params.targetSide);
    const sourceBoard = params.targetSide === 'enemy' ? this.selfBoard : this.enemyBoard;
    const targetBoard = params.targetSide === 'enemy' ? this.enemyBoard : this.selfBoard;
    let origin: THREE.Vector3;
    if (!sourceBoard.isInteractable()) {
      // Quick battle mode (self board hidden): fire from lower foreground toward the target board
      origin = targetBoard.group.localToWorld(new THREE.Vector3(0, 2.2, 8.8));
    } else if (params.originCell) {
      origin = sourceBoard.worldPointForCell(params.originCell.row, params.originCell.col, 0.78);
    } else {
      origin = sourceBoard.worldPointForCell(Math.floor(BOARD_SIZE / 2), params.targetSide === 'enemy' ? 8 : 1, 0.85);
    }
    const dest = targetBoard.worldPointForCell(params.row, params.col, 0.14);
    const beamColor =
      params.color ?? (params.targetSide === 'enemy' ? this.activeTheme.primaryHex : this.activeTheme.secondaryHex);
    this.vfx.launchParabolicBeam(origin, dest, beamColor, params.onImpact, 0.36);
  }

  launchRicochet(params: {
    targetSide: BoardSide;
    from: GridCoord;
    to: GridCoord;
    popupText?: string;
    onImpact: () => void;
  }): void {
    const board = params.targetSide === 'enemy' ? this.enemyBoard : this.selfBoard;
    const fromWorld = board.worldPointForCell(params.from.row, params.from.col, 0.36);
    if (params.popupText) {
      this.vfx.spawnComicPopup(fromWorld, params.popupText, 'ricochet', this.camera, this.width, this.height, {
        size: 0.88,
        dy: -48,
      });
    }
    this.vfx.launchRicochetArc(
      fromWorld,
      board.worldPointForCell(params.to.row, params.to.col, 0.18),
      params.onImpact,
      0.24,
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
    combo?: number;
  }): void {
    const board = params.targetSide === 'enemy' ? this.enemyBoard : this.selfBoard;
    const world = board.worldPointForCell(params.row, params.col, 0.08);

    if (params.outcome === 'miss') {
      board.applyWaveImpulse(params.row, params.col, 2.4, 2.2, 0x3d63ff);
      this.vfx.spawnMissSplash(world, 0x3d63ff);
      this.vfx.spawnComicPopup(world, params.popupText, 'void', this.camera, this.width, this.height, { size: 0.88 });
      return;
    }

    const accent = params.targetSide === 'enemy' ? 0xff3355 : this.activeTheme.secondaryHex;
    const isShatter = params.outcome === 'shattered';
    this.vfx.spawnHitPillar(world, accent, isShatter);
    board.applyWaveImpulse(
      params.row,
      params.col,
      isShatter ? 10.5 : 5.8,
      isShatter ? 5.2 : 3.2,
      isShatter ? 0xffd644 : accent,
    );

    if (!this.reducedMotion) {
      this.cameraRig.addShake(isShatter ? 0.65 : 0.28);
      this.postFx.spikeAberration(isShatter ? 1.0 : 0.45);
      if (isShatter) {
        this.postFx.flashScreen(0.24);
        this.hitStopRemaining = 0.045;
      }
    }

    if (isShatter && params.shatteredResonator) {
      const shattered = params.shatteredResonator;
      const shardColor = params.targetSide === 'enemy' ? this.activeTheme.secondaryHex : this.activeTheme.primaryHex;
      // Briefly materialize the real 3D resonator, flash white, then burst shards from its exact bounding box!
      const tempMod = board.materializeTempResonator(shattered, params.targetSide === 'enemy' ? 'magenta' : 'cyan');
      tempMod.triggerFlash(3.5);
      tempMod.update(this.simTime, 0);

      const cells = getResonatorCells(shattered);
      const midCell = cells[Math.floor((cells.length - 1) / 2)]!;
      const midWorld = board.worldPointForCell(midCell.row, midCell.col, 0.16);

      this.scheduleTimer(() => {
        this.vfx.spawnShatterFromObject(tempMod.group, shardColor);
        tempMod.group.removeFromParent();
        tempMod.dispose();
        board.applyWaveImpulse(midCell.row, midCell.col, 11.0, 5.8, shardColor);
      }, 105);

      this.vfx.spawnComicPopup(midWorld, params.popupText, params.popupTone, this.camera, this.width, this.height, {
        size: 1.12,
      });
      return;
    }

    const comboScale = params.combo && params.combo > 1 ? Math.min(1.34, 1 + (params.combo - 1) * 0.08) : 1;
    this.vfx.spawnComicPopup(world, params.popupText, params.popupTone, this.camera, this.width, this.height, {
      size: comboScale,
    });
  }

  playScanFx(targetSide: BoardSide, scan: EchoScanEntry, popupText?: string): void {
    const board = targetSide === 'enemy' ? this.enemyBoard : this.selfBoard;
    const world = board.worldPointForCell(scan.row, scan.col, 0.08);
    world.x += TILE_STEP / 2;
    world.z += TILE_STEP / 2;
    this.vfx.spawnScanWave(world, 0x7dfff0);
    for (let dr = 0; dr < 2; dr += 1) {
      for (let dc = 0; dc < 2; dc += 1) {
        board.bounceCell(scan.row + dr, scan.col + dc, 3.6, scan.count > 0 ? 0xffd644 : 0x7dfff0);
      }
    }
    this.vfx.spawnComicPopup(world, popupText ?? `SCAN ${scan.label}`, 'scan', this.camera, this.width, this.height, {
      size: 0.94,
    });
  }

  private raycastBoards(clientX: number, clientY: number): { side: BoardSide; coord: GridCoord } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const targets: THREE.Object3D[] = [];
    if (this.selfBoard.isInteractable()) targets.push(this.selfBoard.hitPlane);
    if (this.enemyBoard.isInteractable()) targets.push(this.enemyBoard.hitPlane);
    if (targets.length === 0) return null;

    const hits = this.raycaster.intersectObjects(targets, false);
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

  private pinchMidpoint(): { x: number; y: number } | null {
    if (this.activePointers.size < 2) return null;
    const iter = this.activePointers.values();
    const a = iter.next().value;
    const b = iter.next().value;
    if (!a || !b) return null;
    return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
  }

  private raycastDragPlane(clientX: number, clientY: number, out: THREE.Vector3): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.dragPlane, out);
    if (!hit) return false;
    out.x = THREE.MathUtils.clamp(out.x, -18, 18);
    out.z = THREE.MathUtils.clamp(out.z, -14, 14);
    return true;
  }

  private raycastTray(clientX: number, clientY: number): { id: string; type: ResonatorType } | null {
    if (!this.placementTray.isInteractable()) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    return this.placementTray.raycastSlot(this.raycaster);
  }

  private endCameraPan(): void {
    if (!this.isPanning) return;
    this.isPanning = false;
    this.panPointerId = null;
    this.lastPanPos = null;
    if (!this.isPinching) {
      this.cameraRig.setPanActive(false);
    }
    this.renderer.domElement.style.cursor = 'crosshair';
  }

  private startCameraPan(e: PointerEvent): void {
    this.isPanning = true;
    this.panPointerId = e.pointerId;
    this.cameraRig.setPanActive(true);
    const origin = this.lastPanPos ?? this.pointerDownPos;
    if (origin) {
      this.cameraRig.panByScreenDelta(e.clientX - origin.x, e.clientY - origin.y);
    }
    this.lastPanPos = { x: e.clientX, y: e.clientY };
    this.pointerDownPos = null;
    this.pointerDownSide = null;
    this.pointerDownCoord = null;
    this.pointerDownTraySlot = null;
    this.lastHoveredKey = '';
    this.latestHoverSide = null;
    this.latestHoverCoord = null;
    this.callbacks.onCellHover(null, null);
    this.renderer.domElement.style.cursor = 'grabbing';
  }

  private cancelSinglePointerAction(): void {
    this.endCameraPan();
    if (this.isDraggingPlacement || this.externalDragging) {
      this.isDraggingPlacement = false;
      this.externalDragging = false;
      this.callbacks.onPlacementDragEnd(null);
    }
    this.pointerDownPos = null;
    this.pointerDownSide = null;
    this.pointerDownCoord = null;
    this.pointerDownTraySlot = null;
    this.lastPanPos = null;
    this.panPointerId = null;
  }

  private onPointerMove(e: PointerEvent): void {
    this.wake();
    this.lastPointerClient = { x: e.clientX, y: e.clientY };
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.isPinching) {
        if (this.pinchStartDist !== null) {
          const currentDist = this.pinchDistance();
          if (currentDist && this.pinchStartDist > 8) {
            const ratio = currentDist / this.pinchStartDist;
            const next = this.cameraRig.setZoom(this.pinchStartZoom * ratio);
            this.callbacks.onZoomChange?.(next);
          }
          const mid = this.pinchMidpoint();
          if (mid && this.pinchLastMid && this.cameraRig.canPan()) {
            this.cameraRig.panByScreenDelta(mid.x - this.pinchLastMid.x, mid.y - this.pinchLastMid.y);
          }
          this.pinchLastMid = mid;
        }
        return;
      }
    }

    if (this.isPanning) {
      if (this.panPointerId === null || e.pointerId === this.panPointerId) {
        if (this.lastPanPos) {
          this.cameraRig.panByScreenDelta(e.clientX - this.lastPanPos.x, e.clientY - this.lastPanPos.y);
          this.lastPanPos = { x: e.clientX, y: e.clientY };
        }
      }
      return;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      this.cameraRig.setParallaxTarget(nx, ny);
    }

    if (this.pointerDownPos && !this.isDraggingPlacement) {
      const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      const dragThreshold = e.pointerType === 'touch' ? 9 : 7;
      if (moved >= dragThreshold) {
        if (this.pointerDownTraySlot) {
          const traySlot = this.pointerDownTraySlot;
          this.pointerDownTraySlot = null;
          this.isDraggingPlacement = true;
          this.callbacks.onTrayDragStart?.(traySlot.type, traySlot.id);
        } else if (this.pointerDownSide === 'self' && this.pointerDownCoord) {
          this.isDraggingPlacement = this.callbacks.onPlacementDragStart(this.pointerDownCoord);
        } else if (this.pointerDownSide === null && this.cameraRig.canPan()) {
          this.startCameraPan(e);
          return;
        }
      }
    }

    if (this.dragCarrier.isDragging() && this.raycastDragPlane(e.clientX, e.clientY, this.scratchDragPoint)) {
      this.dragCarrier.setCursorWorldPoint(this.scratchDragPoint);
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
    const trayHit = !this.isDraggingPlacement ? this.raycastTray(e.clientX, e.clientY) : null;
    this.placementTray.setHoveredSlot(trayHit?.id ?? null);
    this.renderer.domElement.style.cursor = this.isDraggingPlacement
      ? 'grabbing'
      : trayHit || (!hit && this.cameraRig.canPan())
        ? 'grab'
        : 'crosshair';

    this.latestHoverSide = hit?.side ?? null;
    this.latestHoverCoord = hit?.coord ?? null;

    const key = hit ? `${hit.side}:${hit.coord.row},${hit.coord.col}` : '';
    if (key !== this.lastHoveredKey) {
      this.lastHoveredKey = key;
      this.callbacks.onCellHover(hit?.side ?? null, hit?.coord ?? null);
    }
  }

  private onPointerDown(e: PointerEvent): void {
    this.lastPointerClient = { x: e.clientX, y: e.clientY };
    if (e.pointerType === 'touch') {
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.activePointers.size >= 2) {
        this.isPinching = true;
        this.pinchStartDist = this.pinchDistance();
        this.pinchStartZoom = this.cameraRig.getTargetZoom();
        this.pinchLastMid = this.pinchMidpoint();
        this.cancelSinglePointerAction();
        this.cameraRig.setPanActive(true);
        return;
      }
    }

    if (e.button === 1 && this.cameraRig.canPan()) {
      e.preventDefault();
      this.lastPanPos = { x: e.clientX, y: e.clientY };
      this.startCameraPan(e);
      return;
    }

    if (e.button !== 0) return;
    this.lastPanPos = { x: e.clientX, y: e.clientY };

    const trayHit = this.raycastTray(e.clientX, e.clientY);
    if (trayHit) {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.pointerDownTraySlot = trayHit;
      this.pointerDownSide = null;
      this.pointerDownCoord = null;
      return;
    }

    const hit = this.raycastBoards(e.clientX, e.clientY);
    if (hit) {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.pointerDownSide = hit.side;
      this.pointerDownCoord = hit.coord;
      this.pointerDownTraySlot = null;
      this.latestHoverSide = hit.side;
      this.latestHoverCoord = hit.coord;
      return;
    }

    if (this.cameraRig.canPan()) {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.pointerDownSide = null;
      this.pointerDownCoord = null;
      this.pointerDownTraySlot = null;
    }
  }

  private onPointerUp(e: PointerEvent): void {
    this.wake();
    if (this.activePointers.has(e.pointerId)) {
      this.activePointers.delete(e.pointerId);
      if (this.isPinching) {
        if (this.activePointers.size < 2) {
          this.pinchStartDist = null;
          this.pinchLastMid = null;
          if (this.activePointers.size === 0) {
            this.isPinching = false;
            this.cameraRig.setPanActive(false);
          }
        }
        return;
      }
    }

    if (this.isPanning) {
      if (this.panPointerId === null || e.pointerId === this.panPointerId) {
        this.endCameraPan();
      }
      return;
    }

    if (this.isDraggingPlacement) {
      const hit = this.raycastBoards(e.clientX, e.clientY);
      const dropCoord = hit?.side === 'self' ? hit.coord : null;
      this.isDraggingPlacement = false;
      this.externalDragging = false;
      this.pointerDownPos = null;
      this.pointerDownSide = null;
      this.pointerDownCoord = null;
      this.pointerDownTraySlot = null;
      this.lastPanPos = null;
      this.renderer.domElement.style.cursor = 'crosshair';
      this.callbacks.onPlacementDragEnd(dropCoord);
      return;
    }

    if (e.button === 0 && this.pointerDownTraySlot) {
      const clickedSlot = this.pointerDownTraySlot;
      this.pointerDownTraySlot = null;
      this.pointerDownPos = null;
      this.lastPanPos = null;
      this.callbacks.onTraySelect?.(clickedSlot.type, clickedSlot.id);
      return;
    }

    if (e.button === 0 && this.pointerDownPos && this.pointerDownSide && this.pointerDownCoord) {
      const hit = this.raycastBoards(e.clientX, e.clientY);
      if (hit && hit.side === this.pointerDownSide) {
        this.callbacks.onCellClick(hit.side, hit.coord, e.pointerType || 'mouse');
      }
    }

    if (this.externalDragging) {
      this.externalDragging = false;
      this.callbacks.onPlacementDragEnd(null);
    }
    this.pointerDownPos = null;
    this.pointerDownSide = null;
    this.pointerDownCoord = null;
    this.pointerDownTraySlot = null;
    this.lastPanPos = null;
  }

  private onPointerCancel(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size === 0) {
      this.isPinching = false;
      this.pinchStartDist = null;
      this.pinchLastMid = null;
      this.cameraRig.setPanActive(false);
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
    this.wake();
    if (!this.cameraRig.canZoom()) return;
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.08 : -0.08;
    const next = this.cameraRig.adjustZoom(step);
    this.callbacks.onZoomChange?.(next);
  }

  private onContextMenu(e: MouseEvent): void {
    e.preventDefault();
    if (this.isDraggingPlacement) {
      this.callbacks.onPlacementDragRotate?.();
      return;
    }
    const hit = this.raycastBoards(e.clientX, e.clientY);
    if (hit) {
      this.callbacks.onCellRightClick(hit.side, hit.coord);
    } else if (this.latestHoverSide && this.latestHoverCoord) {
      this.callbacks.onCellRightClick(this.latestHoverSide, this.latestHoverCoord);
    }
  }

  private onDeviceOrientation(e: DeviceOrientationEvent): void {
    if (e.gamma === null || e.beta === null) return;
    const filtered = this.gyroFilter.update(e.gamma, e.beta);
    if (filtered.changed) {
      this.wake();
      this.cameraRig.setParallaxTarget(filtered.nx, filtered.ny);
    }
  }

  private syncVisualViewportVars(): void {
    const vv = window.visualViewport;
    const nextHeight = Math.round(vv ? vv.height : window.innerHeight);
    const nextTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
    if (nextHeight === this.lastVvHeight && nextTop === this.lastVvTop) return;
    this.lastVvHeight = nextHeight;
    this.lastVvTop = nextTop;
    const docStyle = document.documentElement.style;
    docStyle.setProperty('--vv-height', `${nextHeight}px`);
    docStyle.setProperty('--vv-top', `${nextTop}px`);
  }

  private applyRenderBufferSize(w: number, h: number, pr: number): void {
    this.currentDpr = pr;
    this.renderer.setDrawingBufferSize(w, h, pr);
    setNeonTubeViewportHeight(h * pr);
    this.postFx.resize(w, h, pr);
  }

  private onResize(): void {
    this.syncVisualViewportVars();
    if (this.contextLost) return;
    const { w, h } = this.measureContainer();
    const nativeDpr = window.devicePixelRatio || 1;
    const sizeChanged = w !== this.width || h !== this.height;
    const nativeDprChanged = nativeDpr !== this.lastNativeDpr;
    if (!sizeChanged && !nativeDprChanged) return;
    this.wake();

    if (!this.cameraRig.setViewport(w, h)) return;
    this.width = w;
    this.height = h;
    this.lastNativeDpr = nativeDpr;

    const nextProfile = resolveQualityProfile(this.qualityPreset, {
      viewportWidth: w,
      viewportHeight: h,
      devicePixelRatio: nativeDpr,
    });
    const boundsChanged =
      nextProfile.dprCeiling !== this.qualityProfile.dprCeiling ||
      nextProfile.dprFloor !== this.qualityProfile.dprFloor;
    this.qualityProfile = nextProfile;
    if (boundsChanged) {
      this.governor.reconfigure({
        floor: nextProfile.dprFloor,
        ceiling: nextProfile.dprCeiling,
        start: Math.min(this.currentDpr, nextProfile.dprCeiling),
        enabled: nextProfile.adaptive,
      });
    } else {
      this.governor.notifyResize();
    }

    // Update camera aspect & board framing immediately
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.layoutBoards(false);

    if (this.resizeDebounceTimer !== null) {
      window.clearTimeout(this.resizeDebounceTimer);
      this.resizeDebounceTimer = null;
    }

    if (!sizeChanged) {
      this.applyRenderBufferSize(this.width, this.height, this.governor.getCurrentDpr());
    } else {
      // Debounce GPU backbuffer/RT reallocations during Safari toolbar animations
      this.resizeDebounceTimer = window.setTimeout(() => {
        this.resizeDebounceTimer = null;
        if (this.contextLost || this.disposed) return;
        this.applyRenderBufferSize(this.width, this.height, this.governor.getCurrentDpr());
      }, 120);
    }

    if (window.scrollY !== 0 || window.scrollX !== 0) {
      window.scrollTo(0, 0);
    }
  }

  private onVisibilityOrPageShow(): void {
    if (document.hidden) {
      if (this.rafId !== 0) cancelAnimationFrame(this.rafId);
      this.rafId = 0;
      this.governor.update(0, 0, true);
      return;
    }
    this.onResize();
    this.resumeRendering();
  }

  private onContextLost(e: Event): void {
    e.preventDefault();
    this.contextLost = true;
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.postFx.dispose();
    this.environment.releaseEnvMap();
    releaseSceneResources(this.scene, [...getCachedScanBadgeTextures(), ...this.vfx.getPooledGeometries()]);
  }

  private onContextRestored(): void {
    this.contextLost = false;
    const { w, h } = this.measureContainer();
    this.width = w;
    this.height = h;
    this.lastNativeDpr = window.devicePixelRatio || 1;
    this.qualityProfile = resolveQualityProfile(this.qualityPreset, {
      viewportWidth: w,
      viewportHeight: h,
      devicePixelRatio: this.lastNativeDpr,
    });
    const pr = this.governor.reconfigure({
      floor: this.qualityProfile.dprFloor,
      ceiling: this.qualityProfile.dprCeiling,
      start: this.qualityProfile.dprStart,
      enabled: this.qualityProfile.adaptive,
    });
    this.currentDpr = pr;
    this.vfx.setMaxShards(this.qualityProfile.maxShards);
    this.environment.applyQuality(this.renderer, this.qualityProfile);
    this.environment.rebuildEnvMap(this.renderer);
    reuploadScanBadgeTextures(this.renderer);
    this.postFx = createPostFxRig(
      this.renderer,
      this.scene,
      this.camera,
      this.width,
      this.height,
      pr,
      this.qualityProfile,
    );
    this.applyRenderBufferSize(this.width, this.height, pr);
    this.cameraRig.setViewport(w, h);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.layoutBoards(false);
    void warmArenaShaders(this.renderer, this.scene, this.camera, () => this.disposed || this.contextLost);
    this.resumeRendering();
  }

  private readonly readPerfMetrics = (): PerfMetricsInput => {
    this.renderer.getDrawingBufferSize(this.scratchBufferSize);
    return {
      dpr: this.currentDpr,
      bufWidth: this.scratchBufferSize.x,
      bufHeight: this.scratchBufferSize.y,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      governorLabel: this.governor.getStatusLabel(),
      msaaSamples: this.postFx.msaaSamples,
      preset: this.qualityPreset,
      idle: this.pacer.isIdle(),
    };
  };

  private tick = (now: number): void => {
    if (this.contextLost || this.disposed || this.renderPaused || document.hidden) {
      this.rafId = 0;
      return;
    }
    const flush = this.renderPauseRequested && this.pauseFramesRemaining > 0;
    if (flush) {
      this.pauseFramesRemaining = 0;
      this.renderPaused = true;
      this.rafId = 0;
    } else {
      this.rafId = requestAnimationFrame(this.tick);
    }

    if (this.perfMonitor.enabled) this.perfMonitor.recordRefresh(now);
    const wasIdle = this.pacer.isIdle();
    const target = this.qualityProfile.adaptive ? this.qualityProfile.targetFpsCap : null;
    const busy = this.dragCarrier.isDragging() || this.dragCarrier.isReturning() || this.isPinching ||
      this.isPanning || this.vfx.hasActiveEffects() || this.renderPauseRequested;
    if (!flush && !this.pacer.shouldRender(now, target, busy)) return;

    // Measure and advance time only on draws. Keep intentional idle intervals out of the 30 Hz OS probe.
    const idle = this.pacer.isIdle();
    const rawDtMs = this.lastTime === 0 ? 0 : now - this.lastTime;
    const realDt = Math.min(0.05, Math.max(0.001, rawDtMs / 1000));
    this.lastTime = now;
    if (wasIdle !== idle) this.perfMonitor.reset();

    if (target !== null && !idle && !wasIdle && rawDtMs > 0 && !flush) {
      const nextDpr = this.governor.update(rawDtMs, 1000 / target);
      if (nextDpr !== null && nextDpr !== this.currentDpr) {
        this.applyRenderBufferSize(this.width, this.height, nextDpr);
      }
    }

    let simDt = realDt;
    if (this.hitStopRemaining > 0) {
      this.hitStopRemaining -= realDt;
      simDt = 0;
    }

    this.simTime += simDt;
    this.layoutBoards(false);
    this.cameraRig.update(this.camera, this.simTime, realDt, this.reducedMotion);

    this.environment.update(
      this.simTime,
      simDt,
      this.selfBoard.group.position,
      this.enemyBoard.group.position,
      this.reducedMotion,
      this.selfBoard.getShown(),
      this.enemyBoard.getShown(),
      this.placementTray.group.position,
      this.placementTray.getShown(),
    );
    this.selfBoard.update(this.simTime, simDt, realDt, this.reducedMotion);
    this.enemyBoard.update(this.simTime, simDt, realDt, this.reducedMotion);
    this.placementTray.update(this.simTime, simDt, realDt, this.reducedMotion);
    const dragRes = this.dragCarrier.update(this.simTime, simDt, realDt, this.reducedMotion);
    if (dragRes.arrivedReturnSlotId) {
      this.placementTray.setReturningSlot(null, true);
    }
    this.vfx.update(simDt, realDt);
    this.postFx.update(this.simTime, realDt);

    if (this.perfMonitor.enabled) {
      this.renderer.info.reset();
    }
    this.postFx.render();

    if (this.perfMonitor.enabled && rawDtMs > 0 && wasIdle === idle) {
      this.perfMonitor.recordFrame(now, rawDtMs, this.readPerfMetrics);
    }
  };

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.resizeDebounceTimer !== null) {
      window.clearTimeout(this.resizeDebounceTimer);
      this.resizeDebounceTimer = null;
    }
    if (this.pauseDelayTimer !== null) {
      window.clearTimeout(this.pauseDelayTimer);
      this.pauseDelayTimer = null;
    }
    for (const id of this.pendingTimers) {
      window.clearTimeout(id);
    }
    this.pendingTimers.clear();
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.handleResizeBound);
    window.removeEventListener('orientationchange', this.handleResizeBound);
    window.removeEventListener('pageshow', this.handleVisibilityBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityBound);
    window.visualViewport?.removeEventListener('resize', this.handleResizeBound);
    window.visualViewport?.removeEventListener('scroll', this.handleResizeBound);
    window.removeEventListener('pointerdown', this.wake, true);
    window.removeEventListener('keydown', this.wake, true);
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
    this.placementTray.dispose();
    this.dragCarrier.dispose();
    this.releaseScanBadgePrewarm();
    this.environment.dispose();
    this.vfx.dispose();
    this.perfMonitor.dispose();
    this.postFx.dispose();
    this.renderer.dispose();
    dom.remove();
  }
}
