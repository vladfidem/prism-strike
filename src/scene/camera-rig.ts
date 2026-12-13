import * as THREE from 'three';

export type CameraFocusMode = 'lobby' | 'placement' | 'battle' | 'quick-battle' | 'victory';
export type TurnFocusSide = 'self' | 'enemy' | 'neutral';

export const MIN_ZOOM = 1.0;
export const MAX_ZOOM = 1.55;
export const ZOOM_STEP = 0.15;

export class CameraRig {
  readonly posCurrent = new THREE.Vector3(0, 22, 24);
  readonly lookCurrent = new THREE.Vector3(0, 0, 0);

  private readonly parallaxTarget = new THREE.Vector2();
  private readonly parallaxCurrent = new THREE.Vector2();
  private readonly desiredPos = new THREE.Vector3();
  private readonly desiredLook = new THREE.Vector3();
  private readonly scratchCenter = new THREE.Vector3();

  private width = 1280;
  private height = 720;
  private fovDeg = 36;
  private focusMode: CameraFocusMode = 'lobby';
  private turnFocus: TurnFocusSide = 'neutral';
  private turnFocusCurrent = 0; // -1 = self, 0 = neutral, +1 = enemy
  private zoomTarget = MIN_ZOOM;
  private zoomCurrent = MIN_ZOOM;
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
      // Portrait UX: interactive enemy target board sits at the bottom (closer & larger for thumb aim),
      // while informational own defense matrix sits cleanly above it.
      outSelf.set(0, 0, -7.35);
      outEnemy.set(0, 0, 7.35);
    } else {
      // Desktop: keep both matrices strictly level on the same horizontal plane (y = 0, z = 0)
      outSelf.set(-7.25, 0, 0);
      outEnemy.set(7.25, 0, 0);
    }
  }

  /** World placement coordinates for the 3D resonator staging tray (replaces enemy board slot during placement). */
  getTrayTarget(outTray: THREE.Vector3): void {
    if (this.isPortrait()) {
      outTray.set(0, 0, 5.25);
    } else {
      outTray.set(6.85, 0, 0);
    }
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
    this.focusMode = mode;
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

  setZoom(next: number): number {
    if (!this.canZoom()) {
      this.zoomTarget = MIN_ZOOM;
      return this.zoomTarget;
    }
    const clamped = Math.round(THREE.MathUtils.clamp(next, MIN_ZOOM, MAX_ZOOM) * 100) / 100;
    this.zoomTarget = clamped;
    return this.zoomTarget;
  }

  adjustZoom(delta: number): number {
    return this.setZoom(this.zoomTarget + delta);
  }

  resetZoom(): number {
    this.zoomTarget = MIN_ZOOM;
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
    const pitch = THREE.MathUtils.degToRad(42.5);
    const y = Math.sin(pitch) * zoomedDist + extraLift;
    const z = Math.cos(pitch) * zoomedDist;
    this.desiredLook.copy(look);
    this.desiredPos.set(look.x, y, look.z + z);
  }

  computeDesiredPose(): { pos: THREE.Vector3; look: THREE.Vector3 } {
    const portrait = this.isPortrait();

    if (this.focusMode === 'placement') {
      // Frame BOTH the player's defense grid AND the physical 3D resonator tray
      if (portrait) {
        this.scratchCenter.set(0, 0, -0.55);
        this.computeFitSpan(15.8, 26.8, this.scratchCenter, 0.45);
      } else {
        this.scratchCenter.set(-0.55, 0, 0.45);
        this.computeFitSpan(30.8, 16.2, this.scratchCenter, 0);
      }
      return { pos: this.desiredPos, look: this.desiredLook };
    }

    if (this.focusMode === 'quick-battle') {
      if (portrait) {
        this.scratchCenter.set(0, 0, 7.35 + 0.55);
        this.computeFitSpan(15.8, 14.0, this.scratchCenter, 0.1);
      } else {
        this.scratchCenter.set(7.25, 0, 0.45);
        this.computeFitSpan(15.6, 13.2, this.scratchCenter, 0);
      }
      return { pos: this.desiredPos, look: this.desiredLook };
    }

    if (this.focusMode === 'lobby') {
      // Shift desktop look target left so BOTH level showcase boards sit cleanly to the right of the left lobby panel
      if (portrait) {
        this.scratchCenter.set(0, 0, -0.8);
        this.computeFitSpan(16.2, 23.4, this.scratchCenter, 0.5);
      } else {
        this.scratchCenter.set(-7.7, -0.1, 0.35);
        this.computeFitSpan(38.4, 18.6, this.scratchCenter, -0.6);
      }
      return { pos: this.desiredPos, look: this.desiredLook };
    }

    // Standard side-by-side (desktop) or stacked (portrait) battle & victory with gentle turn focus
    const zoomExtra = Math.max(0, this.zoomCurrent - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM);
    if (portrait) {
      const biasZ = this.turnFocusCurrent * (1.7 + zoomExtra * 1.45);
      this.scratchCenter.set(0, 0, 0.35 + biasZ);
      this.computeFitSpan(16.0, 28.8, this.scratchCenter, 0.45);
    } else {
      const biasX = this.turnFocusCurrent * (1.35 + zoomExtra * 1.55);
      this.scratchCenter.set(biasX, 0, 0.4);
      this.computeFitSpan(34.4, 16.4, this.scratchCenter, 0);
    }
    return { pos: this.desiredPos, look: this.desiredLook };
  }

  snapToDesired(): void {
    this.turnFocusCurrent = this.turnFocus === 'enemy' ? 1 : this.turnFocus === 'self' ? -1 : 0;
    this.zoomCurrent = this.zoomTarget;
    this.computeDesiredPose();
    this.posCurrent.copy(this.desiredPos);
    this.lookCurrent.copy(this.desiredLook);
  }

  update(camera: THREE.PerspectiveCamera, simTime: number, dt: number, reducedMotion: boolean): void {
    const targetBias = this.turnFocus === 'enemy' ? 1 : this.turnFocus === 'self' ? -1 : 0;
    const focusAlpha = 1 - Math.exp(-2.8 * dt);
    const zoomAlpha = 1 - Math.exp(-7.5 * dt);
    const followAlpha = 1 - Math.exp(-5.4 * dt);
    const parallaxAlpha = 1 - Math.exp(-4.2 * dt);

    this.turnFocusCurrent += (targetBias - this.turnFocusCurrent) * focusAlpha;
    this.zoomCurrent += (this.zoomTarget - this.zoomCurrent) * zoomAlpha;

    this.computeDesiredPose();

    const parallaxStrength = reducedMotion ? 0 : this.focusMode === 'lobby' ? 1.15 : 0.65 / this.zoomCurrent;
    this.parallaxCurrent.lerp(this.parallaxTarget, parallaxAlpha);
    this.desiredPos.x += this.parallaxCurrent.x * parallaxStrength * 1.4;
    this.desiredPos.y -= this.parallaxCurrent.y * parallaxStrength * 0.52;
    this.desiredPos.z += this.parallaxCurrent.y * parallaxStrength * 0.72;

    if (this.focusMode === 'lobby' && !reducedMotion) {
      this.desiredPos.x += Math.sin(simTime * 0.34) * 0.65;
      this.desiredPos.z += Math.cos(simTime * 0.27) * 0.45;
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
