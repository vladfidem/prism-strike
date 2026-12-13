import * as THREE from 'three';
import { TILE_STEP } from './resonator-meshes';

const DIM_GRAY = new THREE.Color(0.38, 0.42, 0.54);

/**
 * Kinetic 3D laser targeting reticle: 4 mechanical corner brackets, central dot,
 * and a vertical sky-beam laser that smoothly glides to the target cell and squeezes
 * tight on lock-on. Reused for player aiming, 2×2 ECHO SCAN, LAN ghost cursor, and Bot hunt.
 */
export class LaserReticle {
  readonly group = new THREE.Group();
  readonly baseColor: THREE.Color;

  private readonly ghost: boolean;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly beamMat: THREE.MeshBasicMaterial;
  private readonly corners: THREE.Group[] = [];
  private readonly dot: THREE.Mesh;
  private readonly beam: THREE.Mesh;
  private readonly geometries: THREE.BufferGeometry[] = [];

  private readonly pos = new THREE.Vector3();
  private readonly goal = new THREE.Vector3();
  private size = 1;
  private lock = 0;
  private active = false;
  private blocked = false;

  constructor(parent: THREE.Object3D, colorHex: number, options: { ghost?: boolean } = {}) {
    this.baseColor = new THREE.Color(colorHex);
    this.ghost = Boolean(options.ghost);

    const k = this.ghost ? 1.8 : 2.6;
    this.mat = new THREE.MeshBasicMaterial({
      color: this.baseColor.clone().multiplyScalar(k),
      transparent: true,
      opacity: this.ghost ? 0.78 : 1,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });

    const armGeo = new THREE.BoxGeometry(0.24, 0.032, 0.048);
    this.geometries.push(armGeo);

    for (let i = 0; i < 4; i += 1) {
      const corner = new THREE.Group();
      const a = new THREE.Mesh(armGeo, this.mat);
      const b = new THREE.Mesh(armGeo, this.mat);
      a.position.x = 0.095;
      b.rotation.y = Math.PI / 2;
      b.position.z = 0.095;
      corner.add(a, b);
      corner.rotation.y = (-i * Math.PI) / 2;
      this.corners.push(corner);
      this.group.add(corner);
    }

    const dotGeo = new THREE.CircleGeometry(0.064, 18);
    dotGeo.rotateX(-Math.PI / 2);
    this.geometries.push(dotGeo);
    this.dot = new THREE.Mesh(dotGeo, this.mat);
    this.dot.position.y = 0.025;

    this.beamMat = new THREE.MeshBasicMaterial({
      color: this.baseColor.clone().multiplyScalar(this.ghost ? 1.25 : 2.1),
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const beamGeo = new THREE.CylinderGeometry(0.013, 0.013, 7.2, 6, 1, true);
    beamGeo.translate(0, 3.6, 0);
    this.geometries.push(beamGeo);
    this.beam = new THREE.Mesh(beamGeo, this.beamMat);

    this.group.add(this.dot, this.beam);
    this.group.visible = false;
    parent.add(this.group);
  }

  setColor(colorHex: number): void {
    this.baseColor.setHex(colorHex);
    this.beamMat.color.copy(this.baseColor).multiplyScalar(this.ghost ? 1.25 : 2.1);
  }

  isActive(): boolean {
    return this.active;
  }

  show(localPos: THREE.Vector3, options: { size?: number; blocked?: boolean } = {}): void {
    const nextSize = options.size ?? 1;
    const nextBlocked = Boolean(options.blocked);
    const moved = !this.active || this.goal.distanceToSquared(localPos) > 0.002 || this.size !== nextSize;
    if (!this.active) {
      this.pos.copy(localPos);
      this.group.position.copy(localPos);
    }
    this.goal.copy(localPos);
    this.active = true;
    this.size = nextSize;
    this.blocked = nextBlocked;
    if (moved) {
      this.lock = 0;
    }
    this.group.visible = true;
  }

  hide(): void {
    this.active = false;
    this.group.visible = false;
  }

  update(time: number, dt: number, reducedMotion: boolean): void {
    if (!this.active) return;

    const glide = reducedMotion ? 1 : 1 - Math.exp(-dt * 24);
    this.pos.lerp(this.goal, glide);
    this.group.position.copy(this.pos);

    const settled = this.pos.distanceTo(this.goal) < 0.035;
    this.lock = settled ? Math.min(1, this.lock + dt * 6.5) : 0;

    const half = this.size * TILE_STEP * 0.48;
    const wobble = reducedMotion ? 0 : Math.sin(time * 8) * 0.016 * (1 - this.lock);
    const spread = half + 0.12 - this.lock * 0.11 + wobble;

    for (let i = 0; i < 4; i += 1) {
      const sx = i === 0 || i === 3 ? -1 : 1;
      const sz = i < 2 ? -1 : 1;
      this.corners[i]!.position.set(sx * spread, 0.045, sz * spread);
    }

    this.group.rotation.y = reducedMotion ? 0 : (1 - this.lock) * 0.24 * Math.sin(time * 3.2);

    const boost = this.ghost ? 1.65 : this.blocked ? 1.05 : 2.2 + this.lock * 1.6;
    this.mat.color.copy(this.baseColor).multiplyScalar(boost);
    if (this.blocked) {
      this.mat.color.lerp(DIM_GRAY, 0.65);
    }

    this.beam.visible = !this.blocked;
    this.beamMat.opacity = (this.ghost ? 0.34 : 0.28) + this.lock * 0.36;
    this.dot.scale.setScalar(this.size === 2 ? 2.2 : 1);
  }

  dispose(): void {
    for (const g of this.geometries) g.dispose();
    this.mat.dispose();
    this.beamMat.dispose();
    this.group.removeFromParent();
  }
}
