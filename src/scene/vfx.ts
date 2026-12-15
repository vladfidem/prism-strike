import * as THREE from 'three';

export type PopupTone = 'hit' | 'chain' | 'shattered' | 'void' | 'scan' | 'ricochet';

interface FlashSlot {
  light: THREE.PointLight;
  life: number;
  max: number;
  peak: number;
}

interface ActiveBeam {
  curve: THREE.QuadraticBezierCurve3;
  geo: THREE.BufferGeometry;
  pooled: boolean;
  mat: THREE.MeshBasicMaterial;
  headMat: THREE.MeshBasicMaterial;
  head: THREE.Mesh;
  group: THREE.Group;
  segments: number;
  perSeg: number;
  tailLen: number;
  elapsed: number;
  duration: number;
  maxTime: number;
  onImpact: () => void;
  impacted: boolean;
}

interface PendingShatterBurst {
  minX: number;
  minY: number;
  minZ: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  cx: number;
  cy: number;
  cz: number;
  colorHex: number;
  remaining: number;
}

interface ActivePillar {
  group: THREE.Group;
  outer: THREE.Mesh;
  inner: THREE.Mesh;
  outerMat: THREE.ShaderMaterial;
  innerMat: THREE.ShaderMaterial;
  elapsed: number;
  duration: number;
}

interface ActiveRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  maxRadius: number;
  elapsed: number;
  duration: number;
}

interface ShardSlot {
  active: boolean;
  pos: THREE.Vector3;
  rot: THREE.Vector3;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  size: number;
  grav: number;
  life: number;
  max: number;
  color: THREE.Color;
}

interface ActiveScanWave {
  group: THREE.Group;
  plane: THREE.Mesh;
  boxGeo: THREE.BoxGeometry;
  edgesGeo: THREE.EdgesGeometry;
  edgesMat: THREE.LineBasicMaterial;
  fillMat: THREE.MeshBasicMaterial;
  planeGeo: THREE.PlaneGeometry;
  planeMat: THREE.MeshBasicMaterial;
  elapsed: number;
  duration: number;
}

const MAX_SHARD_POOL = 320;
const FLASH_LIGHT_POOL = 4;
const BEAM_POOL_SIZE = 3;
const BEAM_SEGMENTS = 64;
const BEAM_RADIAL = 6;
const SHARD_SPAWN_BUDGET_PER_FRAME = 36;

const RING_COS = new Float32Array(BEAM_RADIAL + 1);
const RING_SIN = new Float32Array(BEAM_RADIAL + 1);
for (let j = 0; j <= BEAM_RADIAL; j += 1) {
  const a = (j / BEAM_RADIAL) * Math.PI * 2;
  RING_COS[j] = Math.cos(a);
  RING_SIN[j] = Math.sin(a);
}

function createReusableBeamGeometry(): THREE.BufferGeometry {
  const ringStride = BEAM_RADIAL + 1;
  const vertCount = (BEAM_SEGMENTS + 1) * ringStride;
  const positions = new Float32Array(vertCount * 3);
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);

  const indices = new Uint16Array(BEAM_SEGMENTS * BEAM_RADIAL * 6);
  let ptr = 0;
  for (let i = 0; i < BEAM_SEGMENTS; i += 1) {
    for (let j = 0; j < BEAM_RADIAL; j += 1) {
      const a = i * ringStride + j;
      const b = (i + 1) * ringStride + j;
      const c = (i + 1) * ringStride + (j + 1);
      const d = i * ringStride + (j + 1);
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = d;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', posAttr);
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.setDrawRange(0, 0);
  return geo;
}

function hdrColor(hex: number, scale: number): THREE.Color {
  return new THREE.Color(hex).multiplyScalar(scale);
}

function makeAdditiveMat(color: THREE.Color, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    side: THREE.DoubleSide,
  });
}

/** Custom GLSL plasma impact column with scrolling energy bands & radial filaments (NaN-safe for iOS Metal/Safari). */
export function createPlasmaColumnMaterial(colorHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
    uniforms: {
      uColor: { value: hdrColor(colorHex, 3.0) },
      uT: { value: 0 },
      uAlpha: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uT;
      uniform float uAlpha;
      varying vec2 vUv;
      void main() {
        // Clamp base strictly > 0 before pow() to avoid NaN on iOS Safari / Apple GPU HalfFloat bloom targets
        float t = clamp(1.0 - vUv.y, 0.0001, 1.0);
        float fade = pow(t, 1.6) * smoothstep(1.0, 0.96, vUv.y);
        float bands = 0.65 + 0.35 * sin(vUv.y * 40.0 - uT * 30.0);
        float edge = 0.55 + 0.45 * sin(vUv.x * 6.2831 * 3.0 + uT * 8.0);
        vec3 col = max(uColor * fade * bands * edge * max(uAlpha, 0.0), vec3(0.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

export class ArenaVfx {
  private readonly root = new THREE.Group();
  private readonly flashes: FlashSlot[] = [];
  private readonly beams: ActiveBeam[] = [];
  private readonly pillars: ActivePillar[] = [];
  private readonly rings: ActiveRing[] = [];
  private readonly scanWaves: ActiveScanWave[] = [];
  private readonly pendingShatterBursts: PendingShatterBurst[] = [];
  private readonly beamGeoPool: THREE.BufferGeometry[] = [];
  private readonly timers = new Set<number>();

  // Single InstancedMesh pool for all sparks, splashes & shatter crystal shards (1 draw call total)
  private readonly shardGeo: THREE.BufferGeometry;
  private readonly shardMat: THREE.MeshBasicMaterial;
  private readonly shardInstanced: THREE.InstancedMesh;
  private readonly shardSlots: ShardSlot[] = [];
  private shardCursor = 0;
  private maxShardsPerBurst = 90;

  private readonly headGeo: THREE.SphereGeometry;
  private readonly columnGeo: THREE.CylinderGeometry;
  private readonly ringGeo: THREE.RingGeometry;

  // Scratch vectors/matrices for zero-allocation update()
  private readonly projected = new THREE.Vector3();
  private readonly scratchPoint = new THREE.Vector3();
  private readonly scratchEuler = new THREE.Euler();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchScale = new THREE.Vector3();
  private readonly scratchMat4 = new THREE.Matrix4();
  private readonly scratchColor = new THREE.Color();
  private readonly scratchBox = new THREE.Box3();
  private readonly scratchBoxCenter = new THREE.Vector3();
  private readonly scratchBoxSize = new THREE.Vector3();
  private readonly scratchVec = new THREE.Vector3();
  private readonly scratchDir = new THREE.Vector3();
  private readonly scratchTubeP = new THREE.Vector3();
  private readonly scratchTubeT = new THREE.Vector3();
  private readonly scratchTubeN = new THREE.Vector3();
  private readonly scratchTubeB = new THREE.Vector3();
  private readonly scratchTubeUp = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly popupContainer: HTMLElement,
    maxFlashLights = FLASH_LIGHT_POOL,
  ) {
    scene.add(this.root);

    // Pre-allocated fixed pool of dynamic flash PointLights (zero runtime shader recompilation!)
    const lightCount = Math.max(1, Math.min(FLASH_LIGHT_POOL, Math.floor(maxFlashLights)));
    for (let i = 0; i < lightCount; i += 1) {
      const light = new THREE.PointLight(0xffffff, 0, 10, 1.55);
      scene.add(light);
      this.flashes.push({ light, life: 0, max: 1, peak: 0 });
    }

    // Crisp 3D crystal triangle shard geometry (1 draw call for all active shards)
    this.shardGeo = new THREE.BufferGeometry();
    this.shardGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 0.5, 0, -0.45, -0.35, 0.1, 0.45, -0.3, -0.1], 3),
    );
    this.shardGeo.computeVertexNormals();

    this.shardMat = new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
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
        rot: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3(),
        size: 0.1,
        grav: 1,
        life: 0,
        max: 1,
        color: new THREE.Color(0xffffff),
      });
    }

    this.headGeo = new THREE.SphereGeometry(0.16, 12, 10);
    this.columnGeo = new THREE.CylinderGeometry(0.48, 0.48, 1, 24, 1, true);
    this.columnGeo.translate(0, 0.5, 0);
    this.ringGeo = new THREE.RingGeometry(0.84, 1.0, 56);
    this.ringGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < BEAM_POOL_SIZE; i += 1) {
      this.beamGeoPool.push(createReusableBeamGeometry());
    }
  }

  private fillBeamTubePositions(
    geo: THREE.BufferGeometry,
    curve: THREE.QuadraticBezierCurve3,
    radius: number,
  ): void {
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const ringStride = BEAM_RADIAL + 1;

    for (let i = 0; i <= BEAM_SEGMENTS; i += 1) {
      const u = i / BEAM_SEGMENTS;
      curve.getPoint(u, this.scratchTubeP);
      curve.getTangent(u, this.scratchTubeT);

      if (i === 0) {
        if (Math.abs(this.scratchTubeT.y) < 0.92) {
          this.scratchTubeUp.set(0, 1, 0);
        } else {
          this.scratchTubeUp.set(1, 0, 0);
        }
        this.scratchTubeB.crossVectors(this.scratchTubeT, this.scratchTubeUp).normalize();
        this.scratchTubeN.crossVectors(this.scratchTubeB, this.scratchTubeT).normalize();
      } else {
        // Parallel-transport frame along the curve for twist-free rings
        const dot = this.scratchTubeN.dot(this.scratchTubeT);
        this.scratchTubeN.addScaledVector(this.scratchTubeT, -dot);
        if (this.scratchTubeN.lengthSq() < 1e-6) {
          this.scratchTubeUp.set(0, 1, 0);
          this.scratchTubeN.crossVectors(this.scratchTubeUp, this.scratchTubeT);
        }
        this.scratchTubeN.normalize();
        this.scratchTubeB.crossVectors(this.scratchTubeT, this.scratchTubeN).normalize();
      }

      const px = this.scratchTubeP.x;
      const py = this.scratchTubeP.y;
      const pz = this.scratchTubeP.z;
      const nx = this.scratchTubeN.x;
      const ny = this.scratchTubeN.y;
      const nz = this.scratchTubeN.z;
      const bx = this.scratchTubeB.x;
      const by = this.scratchTubeB.y;
      const bz = this.scratchTubeB.z;

      const rowBase = i * ringStride;
      for (let j = 0; j <= BEAM_RADIAL; j += 1) {
        const c = RING_COS[j]! * radius;
        const s = RING_SIN[j]! * radius;
        const idx = (rowBase + j) * 3;
        arr[idx] = px + nx * c + bx * s;
        arr[idx + 1] = py + ny * c + by * s;
        arr[idx + 2] = pz + nz * c + bz * s;
      }
    }

    posAttr.needsUpdate = true;
  }

  private scheduleTimer(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  setMaxShards(maxShards: number): void {
    this.maxShardsPerBurst = Math.max(24, Math.min(MAX_SHARD_POOL, maxShards));
  }

  hasActiveEffects(): boolean {
    return this.beams.length > 0 || this.rings.length > 0 || this.pillars.length > 0 ||
      this.scanWaves.length > 0 || this.pendingShatterBursts.length > 0 || this.shardInstanced.count > 0;
  }

  flashLight(position: THREE.Vector3, colorHex: number, peak = 45, duration = 0.38): void {
    let slot = this.flashes[0]!;
    for (let i = 1; i < this.flashes.length; i += 1) {
      if (this.flashes[i]!.life < slot.life) {
        slot = this.flashes[i]!;
      }
    }
    slot.light.position.copy(position);
    slot.light.color.setHex(colorHex);
    slot.life = duration;
    slot.max = duration;
    slot.peak = peak;
  }

  private spawnShard(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    size: number,
    color: THREE.Color,
    life: number,
    grav = 1,
  ): void {
    const s = this.shardSlots[this.shardCursor]!;
    this.shardCursor = (this.shardCursor + 1) % MAX_SHARD_POOL;
    s.active = true;
    s.pos.copy(pos);
    s.vel.copy(vel);
    s.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
    s.spin.set((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18);
    s.size = size;
    s.grav = grav;
    s.life = life;
    s.max = life;
    s.color.copy(color);
  }

  spawnRing(worldPos: THREE.Vector3, colorHex: number, maxRadius = 2.6, duration = 0.58, yOffset = 0.04): void {
    const mat = makeAdditiveMat(hdrColor(colorHex, 2.5), 1);
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(worldPos.x, worldPos.y + yOffset, worldPos.z);
    mesh.scale.setScalar(0.2);
    this.root.add(mesh);
    this.rings.push({ mesh, mat, maxRadius, elapsed: 0, duration });
  }

  spawnSparks(worldPos: THREE.Vector3, colorHex: number, count = 24, speed = 6.5): void {
    const base = new THREE.Color(colorHex);
    const white = new THREE.Color(0xffffff);
    const actual = Math.min(count, Math.max(12, Math.floor(this.maxShardsPerBurst * 0.45)));
    for (let i = 0; i < actual; i += 1) {
      this.scratchDir.set(Math.random() - 0.5, Math.random() * 1.2 + 0.25, Math.random() - 0.5).normalize();
      this.scratchDir.multiplyScalar(speed * (0.4 + Math.random()));
      this.scratchVec.set(worldPos.x, worldPos.y + 0.18, worldPos.z);
      this.scratchColor.copy(base).lerp(white, Math.random() * 0.55).multiplyScalar(2.8);
      this.spawnShard(this.scratchVec, this.scratchDir, 0.05 + Math.random() * 0.055, this.scratchColor, 0.48 + Math.random() * 0.38);
    }
  }

  /** Smooth 3D parabolic pooled tube beam animated via setDrawRange (zero per-shot GPU buffer allocation). */
  launchParabolicBeam(
    start: THREE.Vector3,
    end: THREE.Vector3,
    colorHex: number,
    onImpact: () => void,
    duration = 0.36,
    arcLift?: number,
    radius = 0.058,
  ): void {
    const dist = start.distanceTo(end);
    const mid = start.clone().lerp(end, 0.5);
    mid.y += arcLift ?? Math.max(3.6, Math.min(7.8, dist * 0.34 + 1.4));

    const curve = new THREE.QuadraticBezierCurve3(start.clone(), mid, end.clone());
    const pooled = this.beamGeoPool.length > 0;
    const geo = pooled ? this.beamGeoPool.pop()! : createReusableBeamGeometry();
    this.fillBeamTubePositions(geo, curve, radius);
    const perSeg = BEAM_RADIAL * 6;
    geo.setDrawRange(0, 0);

    const mat = makeAdditiveMat(hdrColor(colorHex, 3.1));
    const tube = new THREE.Mesh(geo, mat);
    tube.frustumCulled = false;

    const headMat = makeAdditiveMat(hdrColor(0xffffff, 3.8));
    const head = new THREE.Mesh(this.headGeo, headMat);
    head.position.copy(start);

    const group = new THREE.Group();
    group.add(tube, head);
    this.root.add(group);

    const tailLen = 0.38;
    this.beams.push({
      curve,
      geo,
      pooled,
      mat,
      headMat,
      head,
      group,
      segments: BEAM_SEGMENTS,
      perSeg,
      tailLen,
      elapsed: 0,
      duration,
      maxTime: duration * (1 + tailLen) + 0.05,
      onImpact,
      impacted: false,
    });
  }

  launchRicochetArc(
    start: THREE.Vector3,
    end: THREE.Vector3,
    onImpact: () => void,
    duration = 0.24,
  ): void {
    this.launchParabolicBeam(start, end, 0xff9a3d, onImpact, duration, 1.45, 0.044);
  }

  /** Custom GLSL plasma impact column + expanding ring + sparks + pooled flash light. */
  spawnHitPillar(worldPos: THREE.Vector3, colorHex: number, mega = false): void {
    const group = new THREE.Group();
    group.position.set(worldPos.x, worldPos.y, worldPos.z);

    const outerMat = createPlasmaColumnMaterial(colorHex);
    const innerMat = createPlasmaColumnMaterial(0xffffff);
    const outer = new THREE.Mesh(this.columnGeo, outerMat);
    const inner = new THREE.Mesh(this.columnGeo, innerMat);
    inner.scale.set(0.24, 1, 0.24);
    group.add(outer, inner);
    this.root.add(group);

    this.pillars.push({
      group,
      outer,
      inner,
      outerMat,
      innerMat,
      elapsed: 0,
      duration: mega ? 0.85 : 0.68,
    });

    this.spawnRing(worldPos, colorHex, mega ? 4.4 : 3.1, mega ? 0.72 : 0.54);
    this.spawnSparks(worldPos, colorHex, mega ? 34 : 24, mega ? 8.2 : 6.6);
    this.flashLight(
      this.scratchVec.set(worldPos.x, worldPos.y + 1.2, worldPos.z),
      colorHex,
      mega ? 75 : 52,
      mega ? 0.5 : 0.4,
    );
  }

  /** Sonar ring + falling abyss shards for missed shots. */
  spawnMissSplash(worldPos: THREE.Vector3, colorHex = 0x3d63ff): void {
    this.spawnRing(worldPos, colorHex, 1.45, 0.68);
    const secondPos = worldPos.clone();
    this.scheduleTimer(() => {
      this.spawnRing(secondPos, colorHex, 0.92, 0.56);
    }, 115);

    const count = 14;
    this.scratchColor.setHex(colorHex).multiplyScalar(2.1);
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2;
      this.scratchVec.set(worldPos.x + Math.cos(a) * 0.28, worldPos.y + 0.1, worldPos.z + Math.sin(a) * 0.28);
      this.scratchDir.set(Math.cos(a) * 1.25, -2.4 - Math.random() * 1.8, Math.sin(a) * 1.25);
      this.spawnShard(this.scratchVec, this.scratchDir, 0.068, this.scratchColor, 0.68, 0.22);
    }

    this.flashLight(
      this.scratchVec.set(worldPos.x, worldPos.y + 0.65, worldPos.z),
      colorHex,
      16,
      0.3,
    );
  }

  private emitShatterBatch(burst: PendingShatterBurst, count: number): void {
    for (let i = 0; i < count; i += 1) {
      this.scratchVec.set(
        burst.minX + Math.random() * burst.sizeX,
        burst.minY + Math.random() * burst.sizeY,
        burst.minZ + Math.random() * burst.sizeZ,
      );
      this.scratchDir.set(this.scratchVec.x - burst.cx, 0, this.scratchVec.z - burst.cz);
      if (this.scratchDir.lengthSq() < 1e-5) {
        this.scratchDir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
      }
      this.scratchDir.normalize().multiplyScalar(2.1 + Math.random() * 5.2);
      this.scratchDir.y = 3.2 + Math.random() * 6.0;

      const isWhite = Math.random() < 0.28;
      this.scratchColor
        .setHex(isWhite ? 0xffffff : burst.colorHex)
        .multiplyScalar(isWhite ? 3.0 : 1.65 + Math.random() * 1.35);

      this.spawnShard(
        this.scratchVec,
        this.scratchDir,
        0.12 + Math.random() * 0.2,
        this.scratchColor,
        1.15 + Math.random() * 0.72,
      );
    }
  }

  /** Explodes 3D crystal triangles directly from the destroyed resonator's real 3D bounding box. */
  spawnShatterFromObject(object: THREE.Object3D, colorHex: number): void {
    object.updateMatrixWorld(true);
    this.scratchBox.setFromObject(object);
    if (this.scratchBox.isEmpty()) return;

    this.scratchBox.getCenter(this.scratchBoxCenter);
    this.scratchBox.getSize(this.scratchBoxSize);
    const total = this.maxShardsPerBurst;
    const immediate = Math.min(total, SHARD_SPAWN_BUDGET_PER_FRAME);

    const burst: PendingShatterBurst = {
      minX: this.scratchBox.min.x,
      minY: this.scratchBox.min.y,
      minZ: this.scratchBox.min.z,
      sizeX: Math.max(0.25, this.scratchBoxSize.x),
      sizeY: Math.max(0.25, this.scratchBoxSize.y),
      sizeZ: Math.max(0.25, this.scratchBoxSize.z),
      cx: this.scratchBoxCenter.x,
      cy: this.scratchBoxCenter.y,
      cz: this.scratchBoxCenter.z,
      colorHex,
      remaining: total - immediate,
    };

    this.emitShatterBatch(burst, immediate);
    if (burst.remaining > 0) {
      this.pendingShatterBursts.push(burst);
    }

    const ringOrigin = this.scratchBoxCenter.clone().setY(this.scratchBox.min.y);
    this.spawnRing(ringOrigin, colorHex, 4.6, 0.78);
    this.flashLight(this.scratchBoxCenter, 0xffffff, 88, 0.48);
  }

  spawnShatterShards(centers: THREE.Vector3[], colorHex: number): void {
    if (centers.length === 0) return;
    const total = Math.min(this.maxShardsPerBurst, 28 + centers.length * 14);
    for (let i = 0; i < total; i += 1) {
      const origin = centers[i % centers.length]!;
      const angle = Math.random() * Math.PI * 2;
      const speed = 2.4 + Math.random() * 5.4;
      this.scratchVec.set(
        origin.x + (Math.random() - 0.5) * 0.7,
        origin.y + 0.25 + Math.random() * 0.4,
        origin.z + (Math.random() - 0.5) * 0.7,
      );
      this.scratchDir.set(Math.cos(angle) * speed, 3.8 + Math.random() * 5.8, Math.sin(angle) * speed);
      const isWhite = Math.random() < 0.28;
      this.scratchColor.setHex(isWhite ? 0xffffff : colorHex).multiplyScalar(isWhite ? 3.0 : 2.1);
      this.spawnShard(this.scratchVec, this.scratchDir, 0.12 + Math.random() * 0.19, this.scratchColor, 1.1 + Math.random() * 0.6);
    }
    const mid = centers[Math.floor(centers.length / 2)]!;
    this.spawnRing(mid, colorHex, 4.5, 0.76);
    this.flashLight(mid, 0xffffff, 84, 0.46);
  }

  /** Holographic 2×2 ECHO SCAN prism box with oscillating scan laser plane. */
  spawnScanWave(centerWorld: THREE.Vector3, colorHex = 0x7dfff0): void {
    const group = new THREE.Group();
    group.position.set(centerWorld.x, centerWorld.y, centerWorld.z);

    const boxGeo = new THREE.BoxGeometry(2.06, 1.4, 2.06);
    boxGeo.translate(0, 0.7, 0);
    const edgesGeo = new THREE.EdgesGeometry(boxGeo);
    const edgesMat = new THREE.LineBasicMaterial({
      color: hdrColor(colorHex, 2.8),
      transparent: true,
      opacity: 1,
      toneMapped: false,
    });
    const edges = new THREE.LineSegments(edgesGeo, edgesMat);

    const fillMat = makeAdditiveMat(hdrColor(colorHex, 0.25), 0.45);
    const fill = new THREE.Mesh(boxGeo, fillMat);

    const planeGeo = new THREE.PlaneGeometry(2.04, 2.04);
    planeGeo.rotateX(-Math.PI / 2);
    const planeMat = makeAdditiveMat(hdrColor(colorHex, 1.6), 0.8);
    const plane = new THREE.Mesh(planeGeo, planeMat);

    group.add(edges, fill, plane);
    this.root.add(group);

    this.scanWaves.push({
      group,
      plane,
      boxGeo,
      edgesGeo,
      edgesMat,
      fillMat,
      planeGeo,
      planeMat,
      elapsed: 0,
      duration: 1.4,
    });

    this.flashLight(
      this.scratchVec.set(centerWorld.x, centerWorld.y + 1.0, centerWorld.z),
      colorHex,
      24,
      0.55,
    );
  }

  /**
   * Pure GPU-composited CSS @keyframes Spider-Verse halftone comic popup.
   * Projects world position once on spawn — zero DOM mutations inside requestAnimationFrame!
   */
  spawnComicPopup(
    worldPos: THREE.Vector3,
    text: string,
    tone: PopupTone,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    options: { size?: number; dy?: number; delayMs?: number } = {},
  ): void {
    this.projected.copy(worldPos).add(this.scratchVec.set(0, 0.85, 0)).project(camera);
    if (this.projected.z > 1) return;

    const rawX = (this.projected.x * 0.5 + 0.5) * width;
    const rawY = (-this.projected.y * 0.5 + 0.5) * height + (options.dy ?? 0);
    const padX = Math.min(130, width * 0.28);
    const sx = Math.max(padX, Math.min(width - padX, rawX));
    const sy = Math.max(76, Math.min(height - 76, rawY));

    const el = document.createElement('div');
    el.className = `comic-popup comic-popup--${tone}`;
    el.style.left = `${sx.toFixed(1)}px`;
    el.style.top = `${sy.toFixed(1)}px`;
    const tilt = ((Math.random() - 0.5) * 14).toFixed(1);
    el.style.setProperty('--tilt', `${tilt}deg`);
    el.style.setProperty('--pop-size', String(options.size ?? 1));
    if (options.delayMs) {
      el.style.animationDelay = `${options.delayMs}ms`;
    }

    const span = document.createElement('span');
    span.className = 'comic-popup__text';
    span.textContent = text;
    el.appendChild(span);
    this.popupContainer.appendChild(el);

    const ttl = 1280 + (options.delayMs ?? 0);
    this.scheduleTimer(() => {
      el.remove();
    }, ttl);
  }

  clearPopups(): void {
    this.popupContainer.innerHTML = '';
  }

  update(dt: number, realDt = dt): void {
    // Update pooled flash lights using realDt so flashes decay naturally during hit-stop
    for (let i = 0; i < this.flashes.length; i += 1) {
      const f = this.flashes[i]!;
      if (f.life > 0) {
        f.life = Math.max(0, f.life - realDt);
        const k = f.life / f.max;
        f.light.intensity = f.peak * k * k;
      } else {
        f.light.intensity = 0;
      }
    }

    // Parabolic TubeGeometry beams
    for (let i = this.beams.length - 1; i >= 0; i -= 1) {
      const b = this.beams[i]!;
      b.elapsed += dt;
      const p = Math.min(1, b.elapsed / b.duration);
      const eased = 1 - Math.pow(1 - p, 1.6);
      const tail = Math.max(0, b.elapsed / b.duration - b.tailLen);
      const startSeg = Math.floor(Math.min(1, tail) * b.segments);
      const endSeg = Math.floor(eased * b.segments);
      b.geo.setDrawRange(startSeg * b.perSeg, Math.max(0, endSeg - startSeg) * b.perSeg);

      b.curve.getPoint(eased, this.scratchPoint);
      b.head.position.copy(this.scratchPoint);
      b.head.scale.setScalar(1 + Math.sin(b.elapsed * 58) * 0.2);
      b.head.visible = p < 1;

      if (p >= 1 && !b.impacted) {
        b.impacted = true;
        b.onImpact();
      }
      if (b.elapsed >= b.maxTime) {
        this.root.remove(b.group);
        if (b.pooled) {
          b.geo.setDrawRange(0, 0);
          this.beamGeoPool.push(b.geo);
        } else {
          b.geo.dispose();
        }
        b.mat.dispose();
        b.headMat.dispose();
        this.beams.splice(i, 1);
      }
    }

    // Drain budgeted shard bursts across 2–3 frames to avoid single-frame CPU spikes on shatter
    if (this.pendingShatterBursts.length > 0 && dt > 0) {
      let budget = SHARD_SPAWN_BUDGET_PER_FRAME;
      while (budget > 0 && this.pendingShatterBursts.length > 0) {
        const burst = this.pendingShatterBursts[0]!;
        const count = Math.min(budget, burst.remaining);
        this.emitShatterBatch(burst, count);
        burst.remaining -= count;
        budget -= count;
        if (burst.remaining <= 0) {
          this.pendingShatterBursts.shift();
        }
      }
    }

    // GLSL plasma impact columns
    for (let i = this.pillars.length - 1; i >= 0; i -= 1) {
      const p = this.pillars[i]!;
      p.elapsed += dt;
      const k = Math.min(1, p.elapsed / p.duration);
      const w = k < 0.12 ? k / 0.12 : 1 - (k - 0.12) / 0.88;
      const megaBoost = p.duration > 0.75 ? 1.38 : 1.0;
      const h = (2.0 + Math.min(1, k * 6) * 12.0) * megaBoost;
      const rOuter = (0.2 + w * 1.1) * megaBoost;
      const rInner = (0.08 + w * 0.3) * megaBoost;
      p.outer.scale.set(rOuter, h, rOuter);
      p.inner.scale.set(rInner, h * 1.05, rInner);
      p.outerMat.uniforms.uT!.value = p.elapsed;
      p.innerMat.uniforms.uT!.value = p.elapsed;
      p.outerMat.uniforms.uAlpha!.value = w;
      p.innerMat.uniforms.uAlpha!.value = w;

      if (k >= 1) {
        this.root.remove(p.group);
        p.outerMat.dispose();
        p.innerMat.dispose();
        this.pillars.splice(i, 1);
      }
    }

    // Shockwave & sonar rings
    for (let i = this.rings.length - 1; i >= 0; i -= 1) {
      const r = this.rings[i]!;
      r.elapsed += dt;
      const k = Math.min(1, r.elapsed / r.duration);
      const ease = 1 - Math.pow(1 - k, 3);
      r.mesh.scale.setScalar(0.2 + ease * r.maxRadius);
      r.mat.opacity = 1 - k;
      if (k >= 1) {
        this.root.remove(r.mesh);
        r.mat.dispose();
        this.rings.splice(i, 1);
      }
    }

    // Instanced crystal shards / sparks / splash droplets (1 draw call total)
    let activeShardCount = 0;
    for (let i = 0; i < MAX_SHARD_POOL; i += 1) {
      const s = this.shardSlots[i]!;
      if (!s.active) continue;

      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        continue;
      }

      s.vel.y -= 14.5 * s.grav * dt;
      const drag = Math.max(0, 1 - dt * 0.55);
      s.vel.multiplyScalar(drag);
      s.pos.addScaledVector(s.vel, dt);
      if (s.grav >= 0.8 && s.pos.y < 0.04 && s.vel.y < 0) {
        s.pos.y = 0.04;
        s.vel.y *= -0.38;
        s.vel.x *= 0.74;
        s.vel.z *= 0.74;
      }
      s.rot.addScaledVector(s.spin, dt);

      const k = Math.max(0, s.life / s.max);
      const scaleVal = s.size * Math.min(1, k * 2.5);
      this.scratchEuler.set(s.rot.x, s.rot.y, s.rot.z);
      this.scratchQuat.setFromEuler(this.scratchEuler);
      this.scratchScale.setScalar(scaleVal);
      this.scratchMat4.compose(s.pos, this.scratchQuat, this.scratchScale);
      this.shardInstanced.setMatrixAt(activeShardCount, this.scratchMat4);

      this.scratchColor.copy(s.color).multiplyScalar(0.45 + k * 0.55);
      this.shardInstanced.setColorAt(activeShardCount, this.scratchColor);
      activeShardCount += 1;
    }
    this.shardInstanced.count = activeShardCount;
    if (activeShardCount > 0) {
      this.shardInstanced.instanceMatrix.needsUpdate = true;
      if (this.shardInstanced.instanceColor) this.shardInstanced.instanceColor.needsUpdate = true;
    }

    // Holographic ECHO SCAN waves
    for (let i = this.scanWaves.length - 1; i >= 0; i -= 1) {
      const w = this.scanWaves[i]!;
      w.elapsed += dt;
      const k = Math.min(1, w.elapsed / w.duration);
      w.plane.position.y = 1.4 * (0.5 + 0.5 * Math.sin(w.elapsed * 9.5));
      const alpha = k < 0.78 ? 1 : 1 - (k - 0.78) / 0.22;
      w.edgesMat.opacity = alpha;
      w.fillMat.opacity = 0.45 * alpha;
      w.planeMat.opacity = 0.8 * alpha;
      w.group.scale.set(1, Math.min(1, w.elapsed * 5.2), 1);

      if (k >= 1) {
        this.root.remove(w.group);
        w.boxGeo.dispose();
        w.edgesGeo.dispose();
        w.edgesMat.dispose();
        w.fillMat.dispose();
        w.planeGeo.dispose();
        w.planeMat.dispose();
        this.scanWaves.splice(i, 1);
      }
    }
  }

  /** These can be resident on the GPU between effects, with no mesh in the scene. */
  getPooledGeometries(): THREE.BufferGeometry[] {
    return [this.headGeo, this.columnGeo, this.ringGeo, ...this.beamGeoPool];
  }

  dispose(): void {
    for (const id of this.timers) {
      window.clearTimeout(id);
    }
    this.timers.clear();
    this.clearPopups();

    for (const f of this.flashes) {
      f.light.removeFromParent();
    }
    this.flashes.length = 0;

    for (const b of this.beams) {
      if (!b.pooled) {
        b.geo.dispose();
      } else {
        this.beamGeoPool.push(b.geo);
      }
      b.mat.dispose();
      b.headMat.dispose();
    }
    this.beams.length = 0;

    for (const geo of this.getPooledGeometries()) {
      geo.dispose();
    }
    this.beamGeoPool.length = 0;
    this.pendingShatterBursts.length = 0;

    for (const p of this.pillars) {
      p.outerMat.dispose();
      p.innerMat.dispose();
    }
    this.pillars.length = 0;

    for (const r of this.rings) {
      r.mat.dispose();
    }
    this.rings.length = 0;

    for (const w of this.scanWaves) {
      w.boxGeo.dispose();
      w.edgesGeo.dispose();
      w.edgesMat.dispose();
      w.fillMat.dispose();
      w.planeGeo.dispose();
      w.planeMat.dispose();
    }
    this.scanWaves.length = 0;

    this.shardInstanced.dispose();
    this.shardGeo.dispose();
    this.shardMat.dispose();
    this.root.removeFromParent();
  }
}
