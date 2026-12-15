import * as THREE from 'three';
import type { Orientation, ResonatorType } from '../game/engine.mjs';
import {
  TILE_STEP,
  createResonatorMesh,
  orientationToYaw,
  type AnimatedResonatorHandle,
  type ResonatorVisualMode,
} from './resonator-meshes';

export interface DragCarrierStartSpec {
  id: string;
  type: ResonatorType;
  size: number;
  orientation: Orientation;
  startWorldPos: THREE.Vector3;
  startYaw: number;
  initialTargetWorldPos?: THREE.Vector3 | null;
}

export interface DragCarrierSnapTarget {
  worldPos: THREE.Vector3;
  orientation: Orientation;
  valid: boolean;
}

export interface DragCarrierUpdateResult {
  arrivedReturnSlotId: string | null;
}

const FREE_HOVER_Y = 1.05;
const BOARD_HOVER_Y = 0.56;
const GROUND_PROJECTION_Y = 0.06;
const MAX_TILT_RAD = 0.22;
const RETURN_ARRIVE_DIST_SQ = 0.012;
const RETURN_MAX_DURATION = 0.34;

const COLOR_INVALID = new THREE.Color(0xff2a3a);
const COLOR_WHITE = new THREE.Color(0xffffff);

interface ProjectionVisuals {
  group: THREE.Group;
  tetherGroup: THREE.Group;
  bracketMat: THREE.MeshBasicMaterial;
  fillMat: THREE.MeshBasicMaterial;
  tetherMat: THREE.LineBasicMaterial;
  dispose: () => void;
}

function createFootprintProjection(size: number, accentColor: THREE.Color, brightColor: THREE.Color): ProjectionVisuals {
  const group = new THREE.Group();
  const length = size * TILE_STEP - 0.14;
  const width = 0.74;
  const halfL = length / 2 + 0.08;
  const halfW = width / 2 + 0.08;
  const arm = Math.min(0.32, Math.min(halfL, halfW) * 0.65);
  const thick = 0.042;

  const geometries: THREE.BufferGeometry[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const bracketMat = new THREE.MeshBasicMaterial({
    color: brightColor.clone().multiplyScalar(1.35),
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });

  const barX = trackGeo(new THREE.PlaneGeometry(arm, thick));
  barX.rotateX(-Math.PI / 2);
  const barZ = trackGeo(new THREE.PlaneGeometry(thick, arm));
  barZ.rotateX(-Math.PI / 2);

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const bx = new THREE.Mesh(barX, bracketMat);
      bx.position.set(sx * (halfL - arm / 2), 0, sz * halfW);
      const bz = new THREE.Mesh(barZ, bracketMat);
      bz.position.set(sx * halfL, 0, sz * (halfW - arm / 2));
      group.add(bx, bz);
    }
  }

  const fillMat = new THREE.MeshBasicMaterial({
    color: accentColor.clone().multiplyScalar(0.95),
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const fillGeo = trackGeo(new THREE.PlaneGeometry(halfL * 2 - 0.08, halfW * 2 - 0.08));
  fillGeo.rotateX(-Math.PI / 2);
  const fillMesh = new THREE.Mesh(fillGeo, fillMat);
  fillMesh.position.y = -0.005;
  group.add(fillMesh);

  // 4 delicate vertical energy tethers from ground corners up to the floating resonator baseplate (unit height, scaled dynamically)
  const tetherGroup = new THREE.Group();
  const tetherMat = new THREE.LineBasicMaterial({
    color: brightColor.clone().multiplyScalar(1.2),
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const tetherGeo = trackGeo(new THREE.BufferGeometry());
  const corners: Array<[number, number]> = [
    [-halfL + 0.06, -halfW + 0.06],
    [halfL - 0.06, -halfW + 0.06],
    [halfL - 0.06, halfW - 0.06],
    [-halfL + 0.06, halfW - 0.06],
  ];
  const positions = new Float32Array(corners.length * 2 * 3);
  for (let i = 0; i < corners.length; i += 1) {
    const [cx, cz] = corners[i]!;
    const o = i * 6;
    positions[o] = cx;
    positions[o + 1] = 0;
    positions[o + 2] = cz;
    positions[o + 3] = cx;
    positions[o + 4] = 1;
    positions[o + 5] = cz;
  }
  tetherGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const tetherLines = new THREE.LineSegments(tetherGeo, tetherMat);
  tetherGroup.add(tetherLines);
  group.add(tetherGroup);

  return {
    group,
    tetherGroup,
    bracketMat,
    fillMat,
    tetherMat,
    dispose() {
      for (const g of geometries) g.dispose();
      bracketMat.dispose();
      fillMat.dispose();
      tetherMat.dispose();
    },
  };
}

/**
 * Renders a lifted 3D resonator gliding smoothly through world space during placement drag,
 * complete with velocity-driven inertia banking, neon footprint projection brackets, vertical
 * holographic tethers, magnetic board hover snapping, and smooth return-to-slot flight.
 */
export class DragCarrier {
  readonly group = new THREE.Group();

  private readonly carrierNode = new THREE.Group();
  private readonly tiltNode = new THREE.Group();

  private handle: AnimatedResonatorHandle | null = null;
  private projection: ProjectionVisuals | null = null;

  private state: 'idle' | 'dragging' | 'returning' = 'idle';
  private activeId: string | null = null;
  private returningSlotId: string | null = null;
  private returnElapsed = 0;

  private readonly currentPos = new THREE.Vector3();
  private readonly targetPos = new THREE.Vector3();
  private readonly cursorPos = new THREE.Vector3();
  private readonly returnTargetPos = new THREE.Vector3();
  private readonly prevPos = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();

  private hasCursorTarget = false;
  private snapActive = false;
  private snapValid = true;
  private tiltX = 0;
  private tiltZ = 0;
  private currentScale = 1;

  private readonly accentColor = new THREE.Color(0x12f2ff);
  private readonly brightColor = new THREE.Color(0x7dfff0);

  constructor() {
    this.carrierNode.add(this.tiltNode);
    this.group.add(this.carrierNode);
    this.group.visible = false;
  }

  setAccentColor(hex: number): void {
    this.accentColor.setHex(hex);
    this.brightColor.copy(this.accentColor).lerp(COLOR_WHITE, 0.42);
  }

  isDragging(): boolean {
    return this.state === 'dragging';
  }

  isReturning(): boolean {
    return this.state === 'returning';
  }

  getReturningSlotId(): string | null {
    return this.state === 'returning' ? this.returningSlotId : null;
  }

  getActiveId(): string | null {
    return this.activeId;
  }

  getCurrentPose(outPos: THREE.Vector3): { yaw: number; active: boolean } {
    outPos.copy(this.currentPos);
    return {
      yaw: this.handle?.currentYaw ?? 0,
      active: this.state !== 'idle' && this.handle !== null,
    };
  }

  start(spec: DragCarrierStartSpec): void {
    this.clear();

    const handle = createResonatorMesh(`drag-${spec.id}`, spec.type, spec.size, 'cyan');
    const targetYaw = orientationToYaw(spec.orientation);
    handle.currentYaw = spec.startYaw;
    handle.targetYaw = targetYaw;
    handle.pivot.rotation.y = spec.startYaw;
    handle.triggerFlash(0.65);

    this.handle = handle;
    this.tiltNode.add(handle.group);

    this.projection = createFootprintProjection(spec.size, this.accentColor, this.brightColor);
    this.projection.group.rotation.y = spec.startYaw;
    this.group.add(this.projection.group);

    this.state = 'dragging';
    this.activeId = spec.id;
    this.returningSlotId = null;
    this.returnElapsed = 0;
    this.snapActive = false;
    this.snapValid = true;
    this.tiltX = 0;
    this.tiltZ = 0;
    this.currentScale = 1;
    this.velocity.set(0, 0, 0);

    this.currentPos.copy(spec.startWorldPos);
    this.prevPos.copy(spec.startWorldPos);
    if (spec.initialTargetWorldPos) {
      this.cursorPos.copy(spec.initialTargetWorldPos);
      this.hasCursorTarget = true;
      this.targetPos.set(spec.initialTargetWorldPos.x, FREE_HOVER_Y, spec.initialTargetWorldPos.z);
    } else {
      this.cursorPos.copy(spec.startWorldPos);
      this.hasCursorTarget = false;
      this.targetPos.set(spec.startWorldPos.x, FREE_HOVER_Y, spec.startWorldPos.z);
    }

    this.carrierNode.position.copy(this.currentPos);
    this.carrierNode.scale.setScalar(1);
    this.tiltNode.rotation.set(0, 0, 0);
    this.syncProjectionTransform(0);
    this.group.visible = true;
  }

  setCursorWorldPoint(worldPos: THREE.Vector3): void {
    if (this.state !== 'dragging') return;
    this.cursorPos.copy(worldPos);
    this.hasCursorTarget = true;
    if (!this.snapActive) {
      this.targetPos.set(worldPos.x, FREE_HOVER_Y, worldPos.z);
    }
  }

  setBoardSnap(snap: DragCarrierSnapTarget | null, didRotate = false): void {
    if (this.state !== 'dragging' || !this.handle) return;
    if (!snap) {
      this.snapActive = false;
      this.snapValid = true;
      this.handle.setMode('cyan');
      this.targetPos.set(
        this.hasCursorTarget ? this.cursorPos.x : this.currentPos.x,
        FREE_HOVER_Y,
        this.hasCursorTarget ? this.cursorPos.z : this.currentPos.z,
      );
      return;
    }

    this.snapActive = true;
    this.snapValid = snap.valid;
    const mode: ResonatorVisualMode = snap.valid ? 'cyan' : 'invalid';
    this.handle.setMode(mode);
    this.handle.targetYaw = orientationToYaw(snap.orientation);
    if (didRotate) {
      this.handle.triggerRotateFlash();
    }
    this.targetPos.set(snap.worldPos.x, snap.worldPos.y + BOARD_HOVER_Y, snap.worldPos.z);
  }

  setOrientation(orientation: Orientation, flash = true): void {
    if (this.state !== 'dragging' || !this.handle) return;
    this.handle.targetYaw = orientationToYaw(orientation);
    if (flash) {
      this.handle.triggerRotateFlash();
    }
  }

  startReturnToTray(slotId: string, traySlotWorldPos: THREE.Vector3): void {
    if (this.state !== 'dragging' || !this.handle) {
      this.clear();
      return;
    }
    this.state = 'returning';
    this.returningSlotId = slotId;
    this.returnElapsed = 0;
    this.snapActive = false;
    this.snapValid = true;
    this.handle.setMode('cyan');
    this.handle.targetYaw = 0;
    this.returnTargetPos.copy(traySlotWorldPos);
    this.targetPos.copy(traySlotWorldPos);
  }

  clear(): void {
    if (this.handle) {
      this.tiltNode.remove(this.handle.group);
      this.handle.dispose();
      this.handle = null;
    }
    if (this.projection) {
      this.group.remove(this.projection.group);
      this.projection.dispose();
      this.projection = null;
    }
    this.state = 'idle';
    this.activeId = null;
    this.returningSlotId = null;
    this.returnElapsed = 0;
    this.snapActive = false;
    this.snapValid = true;
    this.hasCursorTarget = false;
    this.tiltX = 0;
    this.tiltZ = 0;
    this.currentScale = 1;
    this.velocity.set(0, 0, 0);
    this.tiltNode.rotation.set(0, 0, 0);
    this.carrierNode.scale.setScalar(1);
    this.group.visible = false;
  }

  update(time: number, dt: number, realDt: number, reducedMotion: boolean): DragCarrierUpdateResult {
    if (this.state === 'idle' || !this.handle) {
      return { arrivedReturnSlotId: null };
    }

    const stepDt = Math.max(0.001, realDt);
    this.prevPos.copy(this.currentPos);

    if (this.state === 'returning') {
      this.returnElapsed += stepDt;
      const returnK = 1 - Math.exp(-stepDt * 19);
      this.currentPos.lerp(this.returnTargetPos, returnK);
      // Slight graceful arc while returning to its tray slot
      const distSq = this.currentPos.distanceToSquared(this.returnTargetPos);
      const liftArc = Math.min(0.45, Math.sqrt(distSq) * 0.14);
      this.carrierNode.position.set(this.currentPos.x, this.currentPos.y + liftArc, this.currentPos.z);

      if (distSq <= RETURN_ARRIVE_DIST_SQ || this.returnElapsed >= RETURN_MAX_DURATION) {
        const arrivedSlotId = this.returningSlotId;
        this.clear();
        return { arrivedReturnSlotId: arrivedSlotId };
      }
    } else {
      const followRate = this.snapActive ? 22 : 20;
      const followK = 1 - Math.exp(-stepDt * followRate);
      this.currentPos.lerp(this.targetPos, followK);
      const bob = reducedMotion ? 0 : Math.sin(time * 4.4) * (this.snapActive ? 0.028 : 0.045);
      this.carrierNode.position.set(this.currentPos.x, this.currentPos.y + bob, this.currentPos.z);
    }

    // Velocity-based inertial banking (tilts gently into travel direction)
    const invDt = 1 / stepDt;
    const rawVx = (this.currentPos.x - this.prevPos.x) * invDt;
    const rawVz = (this.currentPos.z - this.prevPos.z) * invDt;
    const velK = 1 - Math.exp(-stepDt * 14);
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, rawVx, velK);
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, rawVz, velK);

    const targetTiltZ = reducedMotion ? 0 : THREE.MathUtils.clamp(-this.velocity.x * 0.015, -MAX_TILT_RAD, MAX_TILT_RAD);
    const targetTiltX = reducedMotion ? 0 : THREE.MathUtils.clamp(this.velocity.z * 0.015, -MAX_TILT_RAD, MAX_TILT_RAD);
    const tiltK = 1 - Math.exp(-stepDt * 12);
    this.tiltX = THREE.MathUtils.lerp(this.tiltX, targetTiltX, tiltK);
    this.tiltZ = THREE.MathUtils.lerp(this.tiltZ, targetTiltZ, tiltK);
    this.tiltNode.rotation.set(this.tiltX, 0, this.tiltZ);

    const goalScale = this.state === 'dragging' ? (this.snapActive ? 1.015 : 1.045) : 1.0;
    this.currentScale = THREE.MathUtils.lerp(this.currentScale, goalScale, 1 - Math.exp(-stepDt * 14));
    this.carrierNode.scale.setScalar(this.currentScale);

    this.handle.update(time, dt);
    this.syncProjectionTransform(time);

    return { arrivedReturnSlotId: null };
  }

  private syncProjectionTransform(time: number): void {
    if (!this.projection || !this.handle) return;

    const proj = this.projection;
    const pos = this.carrierNode.position;
    const altitude = Math.max(0.02, pos.y - GROUND_PROJECTION_Y);
    proj.group.position.set(pos.x, GROUND_PROJECTION_Y, pos.z);
    proj.group.rotation.y = this.handle.currentYaw;
    proj.tetherGroup.scale.set(1, altitude, 1);

    const isInvalid = this.state === 'dragging' && this.snapActive && !this.snapValid;
    const returnFade = this.state === 'returning' ? Math.max(0, Math.min(1, altitude / 0.5)) : 1;
    const pulse = 0.88 + 0.12 * Math.sin(time * 6.5);

    if (isInvalid) {
      proj.bracketMat.color.copy(COLOR_INVALID).multiplyScalar(1.5 * pulse);
      proj.bracketMat.opacity = 0.92 * returnFade;
      proj.fillMat.color.copy(COLOR_INVALID).multiplyScalar(1.1);
      proj.fillMat.opacity = 0.2 * returnFade;
      proj.tetherMat.color.copy(COLOR_INVALID).multiplyScalar(1.3);
      proj.tetherMat.opacity = 0.48 * returnFade;
    } else if (this.snapActive) {
      proj.bracketMat.color.copy(this.brightColor).multiplyScalar(1.45 * pulse);
      proj.bracketMat.opacity = 0.94 * returnFade;
      proj.fillMat.color.copy(this.accentColor).multiplyScalar(1.0);
      proj.fillMat.opacity = 0.2 * returnFade;
      proj.tetherMat.color.copy(this.brightColor).multiplyScalar(1.25);
      proj.tetherMat.opacity = 0.44 * returnFade;
    } else {
      proj.bracketMat.color.copy(this.brightColor).multiplyScalar(1.25 * pulse);
      proj.bracketMat.opacity = 0.72 * returnFade;
      proj.fillMat.color.copy(this.accentColor).multiplyScalar(0.85);
      proj.fillMat.opacity = 0.13 * returnFade;
      proj.tetherMat.color.copy(this.accentColor).multiplyScalar(1.15);
      proj.tetherMat.opacity = 0.34 * returnFade;
    }
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
  }
}
