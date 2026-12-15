import * as THREE from 'three';

export type CameraFocusMode = 'lobby' | 'placement' | 'battle' | 'quick-battle' | 'victory';
export type TurnFocusSide = 'self' | 'enemy' | 'neutral';
export type CameraViewMode = 'perspective' | 'topdown';

export const MIN_ZOOM = 1.0;
export const MAX_ZOOM = 1.55;
export const ZOOM_STEP = 0.15;

const VIEW_STORAGE_KEY = 'prism-strike:camera-view';

export function loadCameraViewMode(): CameraViewMode {
  if (typeof window === 'undefined') return 'perspective';
  try {
    const raw = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (raw === 'perspective' || raw === 'topdown') return raw;
  } catch {
    // Ignore storage access errors
  }
  return 'perspective';
}

export function saveCameraViewMode(mode: CameraViewMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, mode);
  } catch {
    // Ignore storage access errors
  }
}

export interface GyroParallaxOutput {
  nx: number;
  ny: number;
  changed: boolean;
}

/**
 * Low-pass + radial deadzone hysteresis filter for mobile deviceorientation events.
 * Suppresses sub-degree MEMS gyroscope noise that causes thin neon lines to crawl at rest,
 * while preserving smooth tilt parallax with zero jump when crossing the deadzone.
 */
export class GyroParallaxFilter {
  private readonly deadzoneDeg: number;
  private readonly alpha: number;
  private readonly betaNeutralDeg: number;
  private readonly spanDeg: number;

  private initialized = false;
  private filteredGamma = 0;
  private filteredBeta = 42;
  private committedGamma = 0;
  private committedBeta = 42;
  private readonly out: GyroParallaxOutput = { nx: 0, ny: 0, changed: false };

  constructor(options: { deadzoneDeg?: number; alpha?: number; betaNeutralDeg?: number; spanDeg?: number } = {}) {
    this.deadzoneDeg = Math.max(0, options.deadzoneDeg ?? 0.55);
    this.alpha = THREE.MathUtils.clamp(options.alpha ?? 0.16, 0.01, 1);
    this.betaNeutralDeg = options.betaNeutralDeg ?? 42;
    this.spanDeg = Math.max(1, options.spanDeg ?? 26);
  }

  update(gammaDeg: number, betaDeg: number): GyroParallaxOutput {
    if (!Number.isFinite(gammaDeg) || !Number.isFinite(betaDeg)) {
      this.out.changed = false;
      return this.out;
    }

    if (!this.initialized) {
      this.initialized = true;
      this.filteredGamma = gammaDeg;
      this.filteredBeta = betaDeg;
      this.committedGamma = gammaDeg;
      this.committedBeta = betaDeg;
      this.out.nx = THREE.MathUtils.clamp(this.committedGamma / this.spanDeg, -1, 1);
      this.out.ny = THREE.MathUtils.clamp((this.committedBeta - this.betaNeutralDeg) / this.spanDeg, -1, 1);
      this.out.changed = true;
      return this.out;
    }

    this.filteredGamma += (gammaDeg - this.filteredGamma) * this.alpha;
    this.filteredBeta += (betaDeg - this.filteredBeta) * this.alpha;

    const dx = this.filteredGamma - this.committedGamma;
    const dy = this.filteredBeta - this.committedBeta;
    const dist = Math.hypot(dx, dy);

    // A filtered tilt approaches the deadzone asymptotically. Sub-millidegree residuals
    // must not keep waking the renderer after the device has stopped moving.
    if (dist <= this.deadzoneDeg + 0.001) {
      this.out.changed = false;
      return this.out;
    }

    const pull = (dist - this.deadzoneDeg) / dist;
    this.committedGamma += dx * pull;
    this.committedBeta += dy * pull;
    this.out.nx = THREE.MathUtils.clamp(this.committedGamma / this.spanDeg, -1, 1);
    this.out.ny = THREE.MathUtils.clamp((this.committedBeta - this.betaNeutralDeg) / this.spanDeg, -1, 1);
    this.out.changed = true;
    return this.out;
  }

  reset(): void {
    this.initialized = false;
    this.out.nx = 0;
    this.out.ny = 0;
    this.out.changed = false;
  }
}

export class CameraRig {
  readonly posCurrent = new THREE.Vector3(0, 22, 24);
  readonly lookCurrent = new THREE.Vector3(0, 0, 0);

  private readonly parallaxTarget = new THREE.Vector2();
  private readonly parallaxCurrent = new THREE.Vector2();
  private readonly panTarget = new THREE.Vector2();
  private readonly panCurrent = new THREE.Vector2();
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly scratchCenter = new THREE.Vector3();
  private readonly scratchFrame = {
    worldW: 33.2,
    worldD: 15.2,
    centerX: 0,
    centerY: 0,
    centerZ: 0,
    extraLift: 0,
  };

  private width = 1280;
  private height = 720;
  private fovDeg = 36;
  private focusMode: CameraFocusMode = 'lobby';
  private viewMode: CameraViewMode = 'perspective';
  private topDownBlend = 0; // 0 = 42.5° 3D perspective, 1 = 89.4° vertical top-down
  private turnFocus: TurnFocusSide = 'neutral';
  private turnFocusCurrent = 0; // -1 = self, 0 = neutral, +1 = enemy
  private zoomTarget = MIN_ZOOM;
  private zoomCurrent = MIN_ZOOM;
  private panActive = false;
  private shakeIntensity = 0;
  private initialized = false;

  constructor(width: number, height: number, fovDeg = 36) {
    this.fovDeg = fovDeg;
    if (this.isValidViewport(width, height)) {
      this.width = width;
      this.height = height;
      this.snapToDesired();
      this.initialized = true;
    }
  }

  private isValidViewport(w: number, h: number): boolean {
    return Number.isFinite(w) && Number.isFinite(h) && w >= 2 && h >= 2;
  }

  isPortrait(): boolean {
    return this.width / this.height < 1.02;
  }

  getBoardTargets(outSelf: THREE.Vector3, outEnemy: THREE.Vector3): void {
    if (this.isPortrait()) {
      if (this.focusMode === 'placement') {
        // Mobile portrait placement: own defense grid sits at bottom for comfortable thumb reach,
        // while the 3D resonator tray sits cleanly above it.
        outSelf.set(0, 0, 4.35);
        outEnemy.set(0, 0, -8.5);
      } else {
        // Portrait battle/lobby: interactive enemy target board sits at the bottom (closer & larger for thumb aim),
        // while own defense matrix sits cleanly above it.
        outSelf.set(0, 0, -6.8);
        outEnemy.set(0, 0, 6.8);
      }
    } else {
      // Desktop: keep both matrices strictly level on the same horizontal plane (y = 0, z = 0)
      outSelf.set(-7.25, 0, 0);
      outEnemy.set(7.25, 0, 0);
    }
  }

  /** World placement coordinates for the 3D resonator staging tray (replaces enemy board slot during placement). */
  getTrayTarget(outTray: THREE.Vector3): void {
    if (this.isPortrait()) {
      outTray.set(0, 0, -6.55);
    } else {
      outTray.set(6.85, 0, 0);
    }
  }

  getViewMode(): CameraViewMode {
    return this.viewMode;
  }

  setViewMode(mode: CameraViewMode): void {
    this.viewMode = mode;
  }

  toggleViewMode(): CameraViewMode {
    this.viewMode = this.viewMode === 'perspective' ? 'topdown' : 'perspective';
    return this.viewMode;
  }

  setViewport(width: number, height: number): boolean {
    if (!this.isValidViewport(width, height)) return false;
    this.width = width;
    this.height = height;
    if (!this.initialized) {
      this.snapToDesired();
      this.initialized = true;
    }
    return true;
  }

  setFocusMode(mode: CameraFocusMode): void {
    const modeChanged = mode !== this.focusMode;
    this.focusMode = mode;
    if (modeChanged || mode === 'lobby' || mode === 'victory') {
      this.panTarget.set(0, 0);
    }
    if (mode === 'lobby') {
      this.turnFocus = 'neutral';
      this.zoomTarget = MIN_ZOOM;
    } else if (mode === 'placement') {
      this.turnFocus = 'self';
    } else if (mode === 'quick-battle') {
      this.turnFocus = 'enemy';
    } else if (mode === 'victory') {
      this.turnFocus = 'neutral';
      this.zoomTarget = MIN_ZOOM;
    }
    this.clampPanTarget(this.zoomTarget);
  }

  setTurnFocus(side: TurnFocusSide): void {
    this.turnFocus = side;
  }

  getTurnFocus(): TurnFocusSide {
    return this.turnFocus;
  }

  getTargetZoom(): number {
    return this.zoomTarget;
  }

  getCurrentZoom(): number {
    return this.zoomCurrent;
  }

  canZoom(): boolean {
    return this.focusMode !== 'lobby';
  }

  canPan(): boolean {
    return this.focusMode !== 'lobby';
  }

  getPanBounds(zoom = this.zoomTarget): { maxX: number; maxZ: number } {
    if (!this.canPan()) return { maxX: 0, maxZ: 0 };
    const frame = this.computeFrameSpec();
    const z = THREE.MathUtils.clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    const overflowFrac = Math.max(0, 1 - 1 / z);
    // Allow a gentle bounded nudge at 1x zoom, expanding smoothly with zoom so off-screen edges are always reachable
    const baseX = Math.min(2.6, frame.worldW * 0.11);
    const baseZ = Math.min(2.8, frame.worldD * 0.11);
    return {
      maxX: baseX + frame.worldW * 0.5 * overflowFrac,
      maxZ: baseZ + frame.worldD * 0.5 * overflowFrac,
    };
  }

  getPanOffset(): { x: number; z: number } {
    return { x: this.panTarget.x, z: this.panTarget.y };
  }

  private clampPanTarget(zoom = this.zoomTarget): void {
    const { maxX, maxZ } = this.getPanBounds(zoom);
    this.panTarget.x = THREE.MathUtils.clamp(this.panTarget.x, -maxX, maxX);
    this.panTarget.y = THREE.MathUtils.clamp(this.panTarget.y, -maxZ, maxZ);
  }

  setPan(x: number, z: number): { x: number; z: number } {
    if (!this.canPan() || !Number.isFinite(x) || !Number.isFinite(z)) {
      this.panTarget.set(0, 0);
      return { x: 0, z: 0 };
    }
    this.panTarget.set(x, z);
    this.clampPanTarget(this.zoomTarget);
    return this.getPanOffset();
  }

  adjustPan(dx: number, dz: number): { x: number; z: number } {
    if (!Number.isFinite(dx) || !Number.isFinite(dz)) return this.getPanOffset();
    return this.setPan(this.panTarget.x + dx, this.panTarget.y + dz);
  }

  panByScreenDelta(dxPx: number, dyPx: number): { x: number; z: number } {
    if (!this.canPan() || !Number.isFinite(dxPx) || !Number.isFinite(dyPx)) {
      return this.getPanOffset();
    }
    const frame = this.computeFrameSpec();
    const aspect = Math.max(0.42, this.width / this.height);
    const vFov = THREE.MathUtils.degToRad(this.fovDeg);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const distW = frame.worldW / (2 * Math.tan(hFov / 2));
    const distH = frame.worldD / (2 * Math.tan(vFov / 2));
    const zoomedDist = Math.max(distW, distH) / Math.max(MIN_ZOOM, this.zoomCurrent);
    const pitchDeg = THREE.MathUtils.lerp(42.5, 89.4, this.topDownBlend);
    const pitchSin = Math.max(0.45, Math.sin(THREE.MathUtils.degToRad(pitchDeg)));
    const worldPerPx = (2 * zoomedDist * Math.tan(vFov / 2)) / Math.max(1, this.height);
    // Natural map-style drag: dragging right (+dx) pulls the board right, shifting camera look left (-X)
    const deltaX = -dxPx * worldPerPx;
    const deltaZ = (-dyPx * worldPerPx) / pitchSin;
    return this.adjustPan(deltaX, deltaZ);
  }

  setPanActive(active: boolean): void {
    this.panActive = active;
  }

  resetPan(): void {
    this.panTarget.set(0, 0);
  }

  setZoom(next: number): number {
    if (!this.canZoom()) {
      this.zoomTarget = MIN_ZOOM;
      this.panTarget.set(0, 0);
      return this.zoomTarget;
    }
    const clamped = Math.round(THREE.MathUtils.clamp(next, MIN_ZOOM, MAX_ZOOM) * 100) / 100;
    this.zoomTarget = clamped;
    this.clampPanTarget(this.zoomTarget);
    return this.zoomTarget;
  }

  adjustZoom(delta: number): number {
    return this.setZoom(this.zoomTarget + delta);
  }

  resetZoom(): number {
    this.zoomTarget = MIN_ZOOM;
    this.panTarget.set(0, 0);
    return this.zoomTarget;
  }

  setParallaxTarget(nx: number, ny: number): void {
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
    this.parallaxTarget.set(THREE.MathUtils.clamp(nx, -1, 1), THREE.MathUtils.clamp(ny, -1, 1));
  }

  addShake(amount: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, amount);
  }

  private computeFitSpan(worldW: number, worldD: number, look: THREE.Vector3, extraLift: number): void {
    const aspect = Math.max(0.42, this.width / this.height);
    const vFov = THREE.MathUtils.degToRad(this.fovDeg);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
    const distW = worldW / (2 * Math.tan(hFov / 2));
    const distH = worldD / (2 * Math.tan(vFov / 2));
    const baseDist = Math.max(distW, distH);
    const zoomedDist = baseDist / this.zoomCurrent;
    const pitchDeg = THREE.MathUtils.lerp(42.5, 89.4, this.topDownBlend);
    const pitch = THREE.MathUtils.degToRad(pitchDeg);
    const lift = extraLift * (1 - this.topDownBlend);
    const y = Math.sin(pitch) * zoomedDist + lift;
    const z = Math.cos(pitch) * zoomedDist;
    this.desiredLook.copy(look);
    this.desiredPos.set(look.x, y, look.z + z);
  }

  private computeFrameSpec(): {
    worldW: number;
    worldD: number;
    centerX: number;
    centerY: number;
    centerZ: number;
    extraLift: number;
  } {
    const portrait = this.isPortrait();
    const td = this.topDownBlend;
    const out = this.scratchFrame;

    if (this.focusMode === 'placement') {
      // Frame BOTH the player's defense grid AND the physical 3D resonator tray
      if (portrait) {
        // Own board sits at bottom (z = +4.35), 3D tray sits above (z = -6.55).
        // Shift look target toward +Z so both lift into the upper free space and row 10 stays well above the mobile bottom dock (incl. iOS Safari chrome).
        out.centerX = 0;
        out.centerY = 0;
        out.centerZ = THREE.MathUtils.lerp(3.9, 3.05, td);
        out.worldW = THREE.MathUtils.lerp(15.4, 15.6, td);
        out.worldD = THREE.MathUtils.lerp(29.8, 37.8, td);
        out.extraLift = 0.3;
      } else {
        out.centerX = -0.55;
        out.centerY = 0;
        out.centerZ = THREE.MathUtils.lerp(0.55, 0.65, td);
        out.worldW = THREE.MathUtils.lerp(30.2, 27.8, td);
        out.worldD = THREE.MathUtils.lerp(15.6, 17.6, td);
        out.extraLift = 0;
      }
      return out;
    }

    if (this.focusMode === 'quick-battle') {
      if (portrait) {
        out.centerX = 0;
        out.centerY = 0;
        out.centerZ = THREE.MathUtils.lerp(6.8 + 0.35, 6.8 - 0.45, td);
        out.worldW = THREE.MathUtils.lerp(15.0, 14.4, td);
        out.worldD = THREE.MathUtils.lerp(13.6, 17.2, td);
        out.extraLift = 0.1;
      } else {
        out.centerX = 7.25;
        out.centerY = 0;
        out.centerZ = THREE.MathUtils.lerp(0.15, -0.55, td);
        out.worldW = THREE.MathUtils.lerp(15.2, 14.8, td);
        out.worldD = THREE.MathUtils.lerp(13.0, 16.8, td);
        out.extraLift = 0;
      }
      return out;
    }

    if (this.focusMode === 'lobby') {
      // Shift desktop look target left so BOTH level showcase boards sit cleanly to the right of the left lobby panel
      if (portrait) {
        // Shift look target toward +Z so showcase boards lift into the upper viewport above the mobile menu card
        out.centerX = 0;
        out.centerY = 0;
        out.centerZ = THREE.MathUtils.lerp(7.2, 5.8, td);
        out.worldW = THREE.MathUtils.lerp(15.6, 14.4, td);
        out.worldD = THREE.MathUtils.lerp(22.6, 26.8, td);
        out.extraLift = 0.45;
      } else {
        out.centerX = -7.7;
        out.centerY = -0.1;
        out.centerZ = 0.15;
        out.worldW = THREE.MathUtils.lerp(37.8, 35.0, td);
        out.worldD = THREE.MathUtils.lerp(18.0, 18.8, td);
        out.extraLift = -0.5;
      }
      return out;
    }

    // Standard side-by-side (desktop) or stacked (portrait) battle & victory with gentle turn focus
    const zoomExtra = Math.max(0, this.zoomCurrent - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM);
    if (portrait) {
      const biasZ = this.turnFocusCurrent * (1.55 + zoomExtra * 1.4) * (1 - td * 0.72);
      out.centerX = 0;
      out.centerY = 0;
      out.centerZ = THREE.MathUtils.lerp(0.2, -1.65, td) + biasZ;
      out.worldW = THREE.MathUtils.lerp(15.2, 15.0, td);
      out.worldD = THREE.MathUtils.lerp(27.2, 35.4, td);
      out.extraLift = 0.35;
    } else {
      const biasX = this.turnFocusCurrent * (1.25 + zoomExtra * 1.55) * (1 - td * 0.78);
      out.centerX = biasX;
      out.centerY = 0;
      out.centerZ = THREE.MathUtils.lerp(0.15, -0.45, td);
      out.worldW = THREE.MathUtils.lerp(33.2, 30.4, td);
      out.worldD = THREE.MathUtils.lerp(15.2, 17.4, td);
      out.extraLift = 0;
    }
    return out;
  }

  computeDesiredPose(): { pos: THREE.Vector3; look: THREE.Vector3 } {
    const frame = this.computeFrameSpec();
    this.scratchCenter.set(
      frame.centerX + this.panCurrent.x,
      frame.centerY,
      frame.centerZ + this.panCurrent.y,
    );
    this.computeFitSpan(frame.worldW, frame.worldD, this.scratchCenter, frame.extraLift);
    return { pos: this.desiredPos, look: this.desiredLook };
  }

  snapToDesired(): void {
    this.turnFocusCurrent = this.turnFocus === 'enemy' ? 1 : this.turnFocus === 'self' ? -1 : 0;
    this.topDownBlend = this.viewMode === 'topdown' ? 1 : 0;
    this.zoomCurrent = this.zoomTarget;
    this.clampPanTarget(this.zoomTarget);
    this.panCurrent.copy(this.panTarget);
    this.computeDesiredPose();
    this.posCurrent.copy(this.desiredPos);
    this.lookCurrent.copy(this.desiredLook);
  }

  update(camera: THREE.PerspectiveCamera, simTime: number, dt: number, reducedMotion: boolean): void {
    const targetBias = this.turnFocus === 'enemy' ? 1 : this.turnFocus === 'self' ? -1 : 0;
    const targetTopDown = this.viewMode === 'topdown' ? 1 : 0;
    const focusAlpha = 1 - Math.exp(-2.8 * dt);
    const viewAlpha = reducedMotion ? 1 : 1 - Math.exp(-6.8 * dt);
    const zoomAlpha = 1 - Math.exp(-7.5 * dt);
    const panAlpha = 1 - Math.exp(-(this.panActive ? 22.0 : 10.0) * dt);
    const followAlpha = 1 - Math.exp(-(this.panActive ? 15.0 : 5.4) * dt);
    const parallaxAlpha = 1 - Math.exp(-4.2 * dt);

    this.turnFocusCurrent += (targetBias - this.turnFocusCurrent) * focusAlpha;
    this.topDownBlend += (targetTopDown - this.topDownBlend) * viewAlpha;
    this.zoomCurrent += (this.zoomTarget - this.zoomCurrent) * zoomAlpha;
    this.clampPanTarget(this.zoomTarget);
    this.panCurrent.lerp(this.panTarget, panAlpha);

    this.computeDesiredPose();

    const perspectiveFactor = 1 - this.topDownBlend;
    const panParallaxScale = this.panActive ? 0.2 : 1;
    const parallaxStrength =
      reducedMotion
        ? 0
        : (this.focusMode === 'lobby' ? 1.15 : 0.65 / this.zoomCurrent) * perspectiveFactor * panParallaxScale;
    this.parallaxCurrent.lerp(this.parallaxTarget, parallaxAlpha);
    this.desiredPos.x += this.parallaxCurrent.x * parallaxStrength * 1.4;
    this.desiredPos.y -= this.parallaxCurrent.y * parallaxStrength * 0.52;
    this.desiredPos.z += this.parallaxCurrent.y * parallaxStrength * 0.72;

    if (this.focusMode === 'lobby' && !reducedMotion && perspectiveFactor > 0.05) {
      this.desiredPos.x += Math.sin(simTime * 0.34) * 0.65 * perspectiveFactor;
      this.desiredPos.z += Math.cos(simTime * 0.27) * 0.45 * perspectiveFactor;
    }

    this.posCurrent.lerp(this.desiredPos, followAlpha);
    this.lookCurrent.lerp(this.desiredLook, followAlpha);

    let shakeX = 0;
    let shakeY = 0;
    let shakeZ = 0;
    let shakeRoll = 0;
    if (this.shakeIntensity > 0.004) {
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.65);
      const s = this.shakeIntensity * this.shakeIntensity;
      shakeX = Math.sin(simTime * 61.3) * 0.65 * s;
      shakeY = Math.sin(simTime * 47.9 + 1.3) * 0.55 * s;
      shakeZ = Math.sin(simTime * 43.7 + 0.7) * 0.45 * s;
      shakeRoll = Math.sin(simTime * 37.0) * 0.018 * s;
    } else {
      this.shakeIntensity = 0;
    }

    camera.position.set(
      this.posCurrent.x + shakeX,
      this.posCurrent.y + shakeY,
      this.posCurrent.z + shakeZ,
    );
    camera.lookAt(this.lookCurrent);
    if (shakeRoll !== 0) {
      camera.rotateZ(shakeRoll);
    }
  }
}
