import * as THREE from 'three';

export type PopupTone = 'hit' | 'chain' | 'shattered' | 'void' | 'scan' | 'ricochet';

interface CrossRibbon {
  geo: THREE.BufferGeometry;
  positions: Float32Array;
  posAttr: THREE.BufferAttribute;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}

interface ActiveBeam {
  start: THREE.Vector3;
  control: THREE.Vector3;
  end: THREE.Vector3;
  elapsed: number;
  duration: number;
  head: THREE.Mesh;
  outerRibbon: CrossRibbon;
  coreRibbon: CrossRibbon;
  light: THREE.PointLight;
  onImpact: () => void;
  impacted: boolean;
}

interface ActiveArc {
  outerRibbon: CrossRibbon;
  coreRibbon: CrossRibbon;
  elapsed: number;
  duration: number;
  onImpact: () => void;
  impacted: boolean;
}

interface ActivePillar {
  group: THREE.Group;
  coreMat: THREE.MeshBasicMaterial;
  auraMat: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  light: THREE.PointLight;
  elapsed: number;
  duration: number;
}

interface ShardSlot {
  active: boolean;
  pos: THREE.Vector3;
  rot: THREE.Euler;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  baseScale: number;
  elapsed: number;
  duration: number;
  baseColor: THREE.Color;
}

interface ActiveScanWave {
  group: THREE.Group;
  frameMat: THREE.MeshBasicMaterial;
  sheetMat: THREE.MeshBasicMaterial;
  elapsed: number;
  duration: number;
}

interface ActivePopup {
  el: HTMLDivElement;
  worldPos: THREE.Vector3;
  elapsed: number;
  duration: number;
  rise: number;
}

const WHITE = new THREE.Color(0xffffff);
const UP = new THREE.Vector3(0, 1, 0);
const ALT_UP = new THREE.Vector3(1, 0, 0);
const TRAIL_SAMPLES = 20;
const ARC_SAMPLES = 13;
const MAX_SHARD_POOL = 128;

function createCrossRibbon(samples: number, color: number, opacity: number): CrossRibbon {
  const positions = new Float32Array(samples * 4 * 3);
  const indices: number[] = [];
  for (let i = 0; i < samples - 1; i += 1) {
    const a0 = i * 4;
    const a1 = a0 + 1;
    const a2 = (i + 1) * 4;
    const a3 = a2 + 1;
    indices.push(a0, a1, a2, a1, a3, a2);

    const b0 = i * 4 + 2;
    const b1 = b0 + 1;
    const b2 = (i + 1) * 4 + 2;
    const b3 = b2 + 1;
    indices.push(b0, b1, b2, b1, b3, b2);
  }
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setIndex(indices);

  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { geo, positions, posAttr, mesh, mat };
}

export class ArenaVfx {
  private readonly root = new THREE.Group();
  private readonly beams: ActiveBeam[] = [];
  private readonly arcs: ActiveArc[] = [];
  private readonly pillars: ActivePillar[] = [];
  private readonly scanWaves: ActiveScanWave[] = [];
  private readonly popups: ActivePopup[] = [];

  // Single InstancedMesh pool for all shatter crystal shards (1 draw call total)
  private readonly shardGeo: THREE.BufferGeometry;
  private readonly shardMat: THREE.MeshStandardMaterial;
  private readonly shardInstanced: THREE.InstancedMesh;
  private readonly shardSlots: ShardSlot[] = [];
  private maxShardsPerBurst = 56;

  private readonly headGeo: THREE.SphereGeometry;
  private readonly pillarCoreGeo: THREE.CylinderGeometry;
  private readonly pillarAuraGeo: THREE.CylinderGeometry;
  private readonly ringGeo: THREE.RingGeometry;
  private readonly scanBoxGeo: THREE.BoxGeometry;
  private readonly scanSheetGeo: THREE.PlaneGeometry;

  // Scratch vectors/matrices for zero-allocation update()
  private readonly projected = new THREE.Vector3();
  private readonly scratchSpine: THREE.Vector3[];
  private readonly scratchTangent = new THREE.Vector3();
  private readonly scratchSideA = new THREE.Vector3();
  private readonly scratchSideB = new THREE.Vector3();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchScale = new THREE.Vector3();
  private readonly scratchMat4 = new THREE.Matrix4();
  private readonly scratchColor = new THREE.Color();

  constructor(
    scene: THREE.Scene,
    private readonly popupContainer: HTMLElement,
  ) {
    scene.add(this.root);

    this.scratchSpine = Array.from({ length: Math.max(TRAIL_SAMPLES, ARC_SAMPLES) }, () => new THREE.Vector3());

    const shardShape = new THREE.Shape();
    shardShape.moveTo(0, 0.24);
    shardShape.lineTo(-0.16, -0.14);
    shardShape.lineTo(0.18, -0.08);
    shardShape.closePath();
    this.shardGeo = new THREE.ExtrudeGeometry(shardShape, {
      depth: 0.036,
      bevelEnabled: false,
    });
    this.shardGeo.center();

    this.shardMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 1.85,
      metalness: 0.25,
      roughness: 0.14,
      side: THREE.DoubleSide,
    });
    this.shardInstanced = new THREE.InstancedMesh(this.shardGeo, this.shardMat, MAX_SHARD_POOL);
    this.shardInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shardInstanced.frustumCulled = false;
    this.shardInstanced.count = 0;
    this.root.add(this.shardInstanced);

    for (let i = 0; i < MAX_SHARD_POOL; i += 1) {
      this.shardSlots.push({
        active: false,
        pos: new THREE.Vector3(),
        rot: new THREE.Euler(),
        velocity: new THREE.Vector3(),
        spin: new THREE.Vector3(),
        baseScale: 1,
        elapsed: 0,
        duration: 1,
        baseColor: new THREE.Color(0xffffff),
      });
    }

    this.headGeo = new THREE.SphereGeometry(0.21, 16, 16);
    this.pillarCoreGeo = new THREE.CylinderGeometry(0.14, 0.28, 12.5, 20, 1, true);
    this.pillarCoreGeo.translate(0, 6.25, 0);
    this.pillarAuraGeo = new THREE.CylinderGeometry(0.38, 0.68, 11.2, 20, 1, true);
    this.pillarAuraGeo.translate(0, 5.6, 0);
    this.ringGeo = new THREE.RingGeometry(0.32, 0.54, 36);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.scanBoxGeo = new THREE.BoxGeometry(2.05, 0.08, 2.05);
    this.scanSheetGeo = new THREE.PlaneGeometry(2.02, 2.02);
    this.scanSheetGeo.rotateX(-Math.PI / 2);
  }

  setMaxShards(maxShards: number): void {
    this.maxShardsPerBurst = Math.max(16, Math.min(MAX_SHARD_POOL, maxShards));
  }

  private fillCrossRibbon(ribbon: CrossRibbon, samples: number, maxRadius: number, taperHead = false): void {
    const pos = ribbon.positions;
    for (let i = 0; i < samples; i += 1) {
      const p = this.scratchSpine[i]!;
      const prev = this.scratchSpine[Math.max(0, i - 1)]!;
      const next = this.scratchSpine[Math.min(samples - 1, i + 1)]!;
      this.scratchTangent.subVectors(next, prev);
      if (this.scratchTangent.lengthSq() < 1e-8) {
        this.scratchTangent.set(1, 0, 0);
      } else {
        this.scratchTangent.normalize();
      }

      const refUp = Math.abs(this.scratchTangent.y) > 0.92 ? ALT_UP : UP;
      this.scratchSideA.crossVectors(this.scratchTangent, refUp).normalize();
      this.scratchSideB.crossVectors(this.scratchTangent, this.scratchSideA).normalize();

      const u = i / (samples - 1);
      // Taper tail smoothly to a sharp point; optionally taper both ends for arcs
      const profile = taperHead ? 0.22 + Math.sin(u * Math.PI) * 0.78 : Math.pow(1 - u, 1.35);
      const r = maxRadius * profile;

      const ax = this.scratchSideA.x * r;
      const ay = this.scratchSideA.y * r;
      const az = this.scratchSideA.z * r;
      const bx = this.scratchSideB.x * r;
      const by = this.scratchSideB.y * r;
      const bz = this.scratchSideB.z * r;

      const base = i * 12;
      pos[base] = p.x - ax;
      pos[base + 1] = p.y - ay;
      pos[base + 2] = p.z - az;

      pos[base + 3] = p.x + ax;
      pos[base + 4] = p.y + ay;
      pos[base + 5] = p.z + az;

      pos[base + 6] = p.x - bx;
      pos[base + 7] = p.y - by;
      pos[base + 8] = p.z - bz;

      pos[base + 9] = p.x + bx;
      pos[base + 10] = p.y + by;
      pos[base + 11] = p.z + bz;
    }
    ribbon.posAttr.needsUpdate = true;
  }

  launchParabolicBeam(
    start: THREE.Vector3,
    end: THREE.Vector3,
    color: number,
    onImpact: () => void,
    duration = 0.34,
  ): void {
    const mid = start.clone().lerp(end, 0.5);
    const dist = start.distanceTo(end);
    mid.y += Math.max(4.4, Math.min(8.2, dist * 0.44));

    const headMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const head = new THREE.Mesh(this.headGeo, headMat);
    head.position.copy(start);
    this.root.add(head);

    const outerRibbon = createCrossRibbon(TRAIL_SAMPLES, color, 0.78);
    const coreRibbon = createCrossRibbon(TRAIL_SAMPLES, 0xffffff, 0.95);
    this.root.add(outerRibbon.mesh, coreRibbon.mesh);

    const light = new THREE.PointLight(color, 8.5, 8, 1.5);
    light.position.copy(start);
    this.root.add(light);

    this.beams.push({
      start: start.clone(),
      control: mid,
      end: end.clone(),
      elapsed: 0,
      duration,
      head,
      outerRibbon,
      coreRibbon,
      light,
      onImpact,
      impacted: false,
    });
  }

  launchRicochetArc(
    start: THREE.Vector3,
    end: THREE.Vector3,
    onImpact: () => void,
    duration = 0.2,
  ): void {
    for (let i = 0; i < ARC_SAMPLES; i += 1) {
      const u = i / (ARC_SAMPLES - 1);
      const env = Math.sin(u * Math.PI);
      const p = this.scratchSpine[i]!;
      p.copy(start).lerp(end, u);
      p.y += env * 1.18 + (Math.random() - 0.5) * 0.32 * env;
      p.x += (Math.random() - 0.5) * 0.28 * env;
      p.z += (Math.random() - 0.5) * 0.28 * env;
    }

    const outerRibbon = createCrossRibbon(ARC_SAMPLES, 0xffd644, 0.92);
    const coreRibbon = createCrossRibbon(ARC_SAMPLES, 0xffffff, 0.96);
    this.fillCrossRibbon(outerRibbon, ARC_SAMPLES, 0.085, true);
    this.fillCrossRibbon(coreRibbon, ARC_SAMPLES, 0.032, true);
    this.root.add(outerRibbon.mesh, coreRibbon.mesh);

    this.arcs.push({ outerRibbon, coreRibbon, elapsed: 0, duration, onImpact, impacted: false });
  }

  spawnHitPillar(worldPos: THREE.Vector3, color: number, mega = false): void {
    const group = new THREE.Group();
    group.position.set(worldPos.x, 0.16, worldPos.z);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const auraMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: mega ? 0.84 : 0.64,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const core = new THREE.Mesh(this.pillarCoreGeo, coreMat);
    const aura = new THREE.Mesh(this.pillarAuraGeo, auraMat);
    if (mega) {
      core.scale.set(1.65, 1.35, 1.65);
      aura.scale.set(2.1, 1.35, 2.1);
    }
    group.add(core, aura);

    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.position.y = 0.08;
    group.add(ring);

    const light = new THREE.PointLight(color, mega ? 18 : 11, mega ? 11 : 7.5, 1.4);
    light.position.y = 1.6;
    group.add(light);

    this.root.add(group);
    this.pillars.push({
      group,
      coreMat,
      auraMat,
      ring,
      ringMat,
      light,
      elapsed: 0,
      duration: mega ? 0.72 : 0.52,
    });
  }

  spawnShatterShards(centers: THREE.Vector3[], colorHex: number): void {
    const total = Math.min(this.maxShardsPerBurst, 18 + centers.length * 10);
    let spawned = 0;

    for (let sIdx = 0; sIdx < MAX_SHARD_POOL && spawned < total; sIdx += 1) {
      const slot = this.shardSlots[sIdx]!;
      if (slot.active) continue;

      const origin = centers[spawned % centers.length]!;
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.6 + Math.random() * 5.8;

      slot.active = true;
      slot.pos.set(
        origin.x + (Math.random() - 0.5) * 0.7,
        0.38 + Math.random() * 0.4,
        origin.z + (Math.random() - 0.5) * 0.7,
      );
      slot.rot.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      slot.velocity.set(Math.cos(angle) * speed, 4.5 + Math.random() * 6.2, Math.sin(angle) * speed);
      slot.spin.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
      slot.baseScale = 0.55 + Math.random() * 0.95;
      slot.elapsed = 0;
      slot.duration = 0.92 + Math.random() * 0.45;
      slot.baseColor.setHex(colorHex);
      spawned += 1;
    }
  }

  spawnScanWave(centerWorld: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.set(centerWorld.x, 0.34, centerWorld.z);

    const frameMat = new THREE.MeshBasicMaterial({
      color: 0xffd644,
      transparent: true,
      opacity: 0.92,
      wireframe: true,
      blending: THREE.AdditiveBlending,
    });
    group.add(new THREE.Mesh(this.scanBoxGeo, frameMat));

    const sheetMat = new THREE.MeshBasicMaterial({
      color: 0x2ef2ff,
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    group.add(new THREE.Mesh(this.scanSheetGeo, sheetMat));

    this.root.add(group);
    this.scanWaves.push({ group, frameMat, sheetMat, elapsed: 0, duration: 0.78 });
  }

  spawnComicPopup(worldPos: THREE.Vector3, text: string, tone: PopupTone): void {
    const el = document.createElement('div');
    el.className = `comic-popup comic-popup--${tone}`;
    const tilt = ((Math.random() - 0.5) * 12).toFixed(1);
    el.style.setProperty('--tilt', `${tilt}deg`);
    const span = document.createElement('span');
    span.className = 'comic-popup__text';
    span.textContent = text;
    span.setAttribute('data-text', text);
    el.appendChild(span);
    this.popupContainer.appendChild(el);

    this.popups.push({
      el,
      worldPos: worldPos.clone().add(new THREE.Vector3(0, 1.05, 0)),
      elapsed: 0,
      duration: tone === 'shattered' || tone === 'chain' ? 1.18 : 0.88,
      rise: tone === 'void' ? 28 : 54,
    });
  }

  clearPopups(): void {
    for (const p of this.popups) {
      p.el.remove();
    }
    this.popups.length = 0;
  }

  update(dt: number, camera: THREE.PerspectiveCamera, width: number, height: number): void {
    // Parabolic 3D ribbon beams
    for (let i = this.beams.length - 1; i >= 0; i -= 1) {
      const b = this.beams[i]!;
      b.elapsed += dt;
      const t = Math.min(1, b.elapsed / b.duration);
      const easeT = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

      const tailSpan = 0.44;
      for (let s = 0; s < TRAIL_SAMPLES; s += 1) {
        const u = Math.max(0, easeT - (s / (TRAIL_SAMPLES - 1)) * tailSpan);
        const inv = 1 - u;
        this.scratchSpine[s]!.set(
          inv * inv * b.start.x + 2 * inv * u * b.control.x + u * u * b.end.x,
          inv * inv * b.start.y + 2 * inv * u * b.control.y + u * u * b.end.y,
          inv * inv * b.start.z + 2 * inv * u * b.control.z + u * u * b.end.z,
        );
      }

      this.fillCrossRibbon(b.outerRibbon, TRAIL_SAMPLES, 0.14, false);
      this.fillCrossRibbon(b.coreRibbon, TRAIL_SAMPLES, 0.055, false);

      b.head.position.copy(this.scratchSpine[0]!);
      b.light.position.copy(b.head.position);

      if (t >= 1) {
        if (!b.impacted) {
          b.impacted = true;
          b.onImpact();
        }
        const fade = Math.max(0, 1 - (b.elapsed - b.duration) / 0.15);
        b.head.visible = false;
        b.light.intensity = 8.5 * fade;
        b.outerRibbon.mat.opacity = 0.78 * fade;
        b.coreRibbon.mat.opacity = 0.95 * fade;
        if (fade <= 0) {
          this.root.remove(b.head, b.outerRibbon.mesh, b.coreRibbon.mesh, b.light);
          (b.head.material as THREE.Material).dispose();
          b.outerRibbon.geo.dispose();
          b.outerRibbon.mat.dispose();
          b.coreRibbon.geo.dispose();
          b.coreRibbon.mat.dispose();
          this.beams.splice(i, 1);
        }
      }
    }

    // Ricochet 3D ribbon arcs
    for (let i = this.arcs.length - 1; i >= 0; i -= 1) {
      const a = this.arcs[i]!;
      a.elapsed += dt;
      if (a.elapsed >= a.duration * 0.55 && !a.impacted) {
        a.impacted = true;
        a.onImpact();
      }
      const alpha = Math.max(0, 1 - a.elapsed / (a.duration * 1.45));
      a.outerRibbon.mat.opacity = 0.92 * alpha;
      a.coreRibbon.mat.opacity = 0.96 * alpha;
      if (alpha <= 0) {
        this.root.remove(a.outerRibbon.mesh, a.coreRibbon.mesh);
        a.outerRibbon.geo.dispose();
        a.outerRibbon.mat.dispose();
        a.coreRibbon.geo.dispose();
        a.coreRibbon.mat.dispose();
        this.arcs.splice(i, 1);
      }
    }

    // Plasma impact pillars
    for (let i = this.pillars.length - 1; i >= 0; i -= 1) {
      const p = this.pillars[i]!;
      p.elapsed += dt;
      const u = Math.min(1, p.elapsed / p.duration);
      const pinch = Math.max(0.04, 1 - u * 0.88);
      p.group.children[0]!.scale.x = pinch * (p.duration > 0.6 ? 1.65 : 1);
      p.group.children[0]!.scale.z = pinch * (p.duration > 0.6 ? 1.65 : 1);
      p.group.children[1]!.scale.x = (0.7 + u * 0.9) * (p.duration > 0.6 ? 2.1 : 1);
      p.group.children[1]!.scale.z = (0.7 + u * 0.9) * (p.duration > 0.6 ? 2.1 : 1);
      p.coreMat.opacity = (1 - u) * (1 - u);
      p.auraMat.opacity = (1 - u) * 0.65;
      const ringScale = 0.6 + u * (p.duration > 0.6 ? 5.6 : 3.4);
      p.ring.scale.setScalar(ringScale);
      p.ringMat.opacity = (1 - u) * 0.92;
      p.light.intensity = (1 - u) * (p.duration > 0.6 ? 18 : 11);
      if (u >= 1) {
        this.root.remove(p.group);
        p.coreMat.dispose();
        p.auraMat.dispose();
        p.ringMat.dispose();
        this.pillars.splice(i, 1);
      }
    }

    // Instanced shatter crystal shards (1 draw call for all active shards)
    let activeShardCount = 0;
    for (let i = 0; i < MAX_SHARD_POOL; i += 1) {
      const s = this.shardSlots[i]!;
      if (!s.active) continue;

      s.elapsed += dt;
      const u = Math.min(1, s.elapsed / s.duration);
      if (u >= 1) {
        s.active = false;
        continue;
      }

      s.velocity.y -= 17.5 * dt;
      s.pos.addScaledVector(s.velocity, dt);
      if (s.pos.y < 0.18 && s.velocity.y < 0) {
        s.pos.y = 0.18;
        s.velocity.y *= -0.42;
        s.velocity.x *= 0.76;
        s.velocity.z *= 0.76;
      }
      s.rot.x += s.spin.x * dt;
      s.rot.y += s.spin.y * dt;
      s.rot.z += s.spin.z * dt;

      const shrink = u > 0.6 ? Math.max(0.001, 1 - (u - 0.6) / 0.4) : 1;
      const scaleVal = s.baseScale * shrink;
      this.scratchQuat.setFromEuler(s.rot);
      this.scratchScale.set(scaleVal, scaleVal, scaleVal);
      this.scratchMat4.compose(s.pos, this.scratchQuat, this.scratchScale);
      this.shardInstanced.setMatrixAt(activeShardCount, this.scratchMat4);

      const colorMix = Math.min(1, u * 4.5);
      this.scratchColor.copy(WHITE).lerp(s.baseColor, colorMix);
      this.shardInstanced.setColorAt(activeShardCount, this.scratchColor);
      activeShardCount += 1;
    }
    this.shardInstanced.count = activeShardCount;
    if (activeShardCount > 0) {
      this.shardInstanced.instanceMatrix.needsUpdate = true;
      if (this.shardInstanced.instanceColor) this.shardInstanced.instanceColor.needsUpdate = true;
    }

    // Scan waves
    for (let i = this.scanWaves.length - 1; i >= 0; i -= 1) {
      const w = this.scanWaves[i]!;
      w.elapsed += dt;
      const u = Math.min(1, w.elapsed / w.duration);
      w.group.position.y = 0.25 + u * 1.45;
      const scale = 1 + u * 0.48;
      w.group.scale.set(scale, 1, scale);
      w.frameMat.opacity = (1 - u) * 0.92;
      w.sheetMat.opacity = (1 - u) * 0.42;
      if (u >= 1) {
        this.root.remove(w.group);
        w.frameMat.dispose();
        w.sheetMat.dispose();
        this.scanWaves.splice(i, 1);
      }
    }

    // Synchronized comic halftone HTML popups
    for (let i = this.popups.length - 1; i >= 0; i -= 1) {
      const p = this.popups[i]!;
      p.elapsed += dt;
      const u = Math.min(1, p.elapsed / p.duration);
      this.projected.copy(p.worldPos).project(camera);
      const sx = (this.projected.x * 0.5 + 0.5) * width;
      const sy = (-this.projected.y * 0.5 + 0.5) * height - Math.pow(u, 0.55) * p.rise;
      const popScale =
        u < 0.14
          ? THREE.MathUtils.lerp(0.35, 1.24, u / 0.14)
          : u < 0.26
            ? THREE.MathUtils.lerp(1.24, 1.0, (u - 0.14) / 0.12)
            : 1.0;
      const opacity = u > 0.72 ? Math.max(0, 1 - (u - 0.72) / 0.28) : 1;
      p.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${popScale.toFixed(3)}) rotate(var(--tilt))`;
      p.el.style.opacity = opacity.toFixed(3);
      if (u >= 1) {
        p.el.remove();
        this.popups.splice(i, 1);
      }
    }
  }

  dispose(): void {
    this.clearPopups();
    for (const b of this.beams) {
      (b.head.material as THREE.Material).dispose();
      b.outerRibbon.geo.dispose();
      b.outerRibbon.mat.dispose();
      b.coreRibbon.geo.dispose();
      b.coreRibbon.mat.dispose();
    }
    this.beams.length = 0;

    for (const a of this.arcs) {
      a.outerRibbon.geo.dispose();
      a.outerRibbon.mat.dispose();
      a.coreRibbon.geo.dispose();
      a.coreRibbon.mat.dispose();
    }
    this.arcs.length = 0;

    for (const p of this.pillars) {
      p.coreMat.dispose();
      p.auraMat.dispose();
      p.ringMat.dispose();
    }
    this.pillars.length = 0;

    for (const w of this.scanWaves) {
      w.frameMat.dispose();
      w.sheetMat.dispose();
    }
    this.scanWaves.length = 0;

    this.shardGeo.dispose();
    this.shardMat.dispose();
    this.headGeo.dispose();
    this.pillarCoreGeo.dispose();
    this.pillarAuraGeo.dispose();
    this.ringGeo.dispose();
    this.scanBoxGeo.dispose();
    this.scanSheetGeo.dispose();
  }
}
