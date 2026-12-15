import * as THREE from 'three';
import type { Orientation, PlacedResonator, ResonatorType } from '../game/engine.mjs';

export const TILE_STEP = 1.04;

export type ResonatorVisualMode = 'cyan' | 'magenta' | 'valid' | 'invalid';

export interface AnimatedResonatorHandle {
  id: string;
  type: ResonatorType;
  size: number;
  group: THREE.Group;
  pivot: THREE.Group;
  targetYaw: number;
  currentYaw: number;
  targetPosition: THREE.Vector3;
  baseY: number;
  flash: number;
  shake: number;
  damage: number;
  setMode: (mode: ResonatorVisualMode) => void;
  setDamage: (fraction: number) => void;
  triggerFlash: (intensity?: number) => void;
  triggerRotateFlash: () => void;
  triggerRejectShake: () => void;
  triggerPlaceBounce: () => void;
  update: (time: number, dt: number) => void;
  dispose: () => void;
}

interface GlowEntry {
  mat: THREE.MeshBasicMaterial | THREE.LineBasicMaterial;
  k: number;
  whiteMix: number;
}

const PALETTES: Record<
  ResonatorVisualMode,
  { accent: number; housing: number; glassOpacity: number; transparent: boolean; hullOpacity: number }
> = {
  cyan: {
    accent: 0x12f2ff,
    housing: 0x222a4d,
    glassOpacity: 0.28,
    transparent: false,
    hullOpacity: 1,
  },
  magenta: {
    accent: 0xff2bd6,
    housing: 0x321c44,
    glassOpacity: 0.28,
    transparent: false,
    hullOpacity: 1,
  },
  valid: {
    accent: 0x7dfff0,
    housing: 0x174555,
    glassOpacity: 0.34,
    transparent: true,
    hullOpacity: 0.62,
  },
  invalid: {
    accent: 0xff2a3a,
    housing: 0x4b1224,
    glassOpacity: 0.36,
    transparent: true,
    hullOpacity: 0.66,
  },
};

// Per-mode luminance compensation so cyan stays razor-crisp without blooming into white haze,
// while deeper-luminance magenta reaches the same subtle neon halo threshold.
const MODE_GLOW_SCALE: Record<ResonatorVisualMode, number> = {
  cyan: 0.52,
  magenta: 0.96,
  valid: 0.56,
  invalid: 0.78,
};
const PURE_WHITE = new THREE.Color(0xffffff);
const WHITE_HDR = new THREE.Color(5, 5, 5);
const SCRATCH_COLOR = new THREE.Color();
const SCRATCH_BASE = new THREE.Color();
const SCRATCH_HOUSING_BASE = new THREE.Color(0x16192c);

let resonatorThemeRevision = 0;

/**
 * Updates the shared 'cyan' (defense/self) and 'magenta' (target/enemy) resonator
 * accent & housing palettes so every live 3D resonator (boards, tray, drag carrier,
 * lobby showcase) automatically adopts the active Arena Theme on the next frame.
 */
export function setResonatorThemeColors(primaryHex: number, secondaryHex: number): void {
  PALETTES.cyan.accent = primaryHex;
  PALETTES.magenta.accent = secondaryHex;
  PALETTES.cyan.housing = SCRATCH_HOUSING_BASE.clone().lerp(new THREE.Color(primaryHex), 0.16).getHex();
  PALETTES.magenta.housing = SCRATCH_HOUSING_BASE.clone().lerp(new THREE.Color(secondaryHex), 0.18).getHex();
  resonatorThemeRevision += 1;
}

export function orientationToYaw(orientation: Orientation): number {
  return orientation === 'v' ? -Math.PI / 2 : 0;
}

export function resonatorCenterLocal(row: number, col: number, size: number, orientation: Orientation): THREE.Vector3 {
  const halfGrid = 4.5 * TILE_STEP;
  const spanOffset = ((size - 1) * TILE_STEP) / 2;
  const x = col * TILE_STEP - halfGrid + (orientation === 'h' ? spanOffset : 0);
  const z = row * TILE_STEP - halfGrid + (orientation === 'v' ? spanOffset : 0);
  return new THREE.Vector3(x, 0, z);
}

/**
 * Procedural 3D energy resonator models built along +X, base flush at y = 0.
 * Combines lightweight dark anodized housings (MeshStandardMaterial), translucent
 * tinted glass shells, and unlit HDR neon elements (toneMapped: false) for crisp
 * selective bloom with minimal GPU cost.
 */
export function createResonatorMesh(
  id: string,
  type: ResonatorType,
  size: number,
  initialMode: ResonatorVisualMode = 'cyan',
): AnimatedResonatorHandle {
  const group = new THREE.Group();
  const pivot = new THREE.Group();
  group.add(pivot);

  const pal = PALETTES[initialMode];
  const accentColor = new THREE.Color(pal.accent);
  let appliedThemeRev = resonatorThemeRevision;
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const glows: GlowEntry[] = [];
  const housings: THREE.MeshStandardMaterial[] = [];
  const glasses: THREE.MeshStandardMaterial[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const makeHousing = (): THREE.MeshStandardMaterial => {
    const m = trackMat(
      new THREE.MeshStandardMaterial({
        color: pal.housing,
        metalness: 0.85,
        roughness: 0.25,
        emissive: 0x000000,
        transparent: pal.transparent,
        opacity: pal.hullOpacity,
        fog: false,
      }),
    );
    housings.push(m);
    return m;
  };

  const makeGlass = (): THREE.MeshStandardMaterial => {
    const m = trackMat(
      new THREE.MeshStandardMaterial({
        color: accentColor.clone().multiplyScalar(0.42),
        emissive: accentColor.clone().multiplyScalar(0.14),
        metalness: 0.2,
        roughness: 0.06,
        transparent: true,
        opacity: pal.glassOpacity,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
    glasses.push(m);
    return m;
  };

  const makeGlow = (k = 2.4, whiteMix = 0): THREE.MeshBasicMaterial => {
    const scaledK = k * MODE_GLOW_SCALE[initialMode];
    const base = accentColor.clone();
    if (whiteMix > 0) base.lerp(new THREE.Color(0xffffff), whiteMix);
    const m = trackMat(
      new THREE.MeshBasicMaterial({
        color: base.multiplyScalar(scaledK),
        toneMapped: false,
        transparent: pal.transparent,
        opacity: pal.transparent ? 0.88 : 1,
        fog: false,
      }),
    );
    glows.push({ mat: m, k, whiteMix });
    return m;
  };

  const makeLineGlow = (k = 2.4, whiteMix = 0): THREE.LineBasicMaterial => {
    const scaledK = k * MODE_GLOW_SCALE[initialMode];
    const base = accentColor.clone();
    if (whiteMix > 0) base.lerp(new THREE.Color(0xffffff), whiteMix);
    const m = trackMat(
      new THREE.LineBasicMaterial({
        color: base.multiplyScalar(scaledK),
        toneMapped: false,
        transparent: true,
        opacity: pal.transparent ? 0.82 : 1,
        fog: false,
      }),
    );
    glows.push({ mat: m, k, whiteMix });
    return m;
  };

  const addMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    noHolo = false,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(trackGeo(geo), mat);
    mesh.position.set(x, y, z);
    if (noHolo) mesh.userData.noHolo = true;
    pivot.add(mesh);
    return mesh;
  };

  const length = size * TILE_STEP - 0.2;
  const width = 0.64;
  const seed = Math.random() * 100;
  const animators: Array<(t: number, dt: number) => void> = [];

  const addBasePlate = (housing: THREE.MeshStandardMaterial) => {
    addMesh(new THREE.BoxGeometry(length, 0.1, width), housing, 0, 0.055, 0);
    const railMat = makeGlow(2.1);
    for (const side of [-1, 1]) {
      addMesh(new THREE.BoxGeometry(length - 0.06, 0.026, 0.026), railMat, 0, 0.115, side * (width / 2), true);
    }
  };

  if (type === 'titan') {
    const housing = makeHousing();
    const glass = makeGlass();
    addBasePlate(housing);

    const shellLen = length - 0.44;
    const shell = addMesh(new THREE.CylinderGeometry(0.28, 0.28, shellLen, 22, 1, true), glass, 0, 0.47, 0);
    shell.rotation.z = Math.PI / 2;

    const collarGlow = makeGlow(2.6);
    for (const s of [-1, 1]) {
      const cap = addMesh(
        new THREE.CylinderGeometry(0.32, 0.32, 0.16, 22),
        housing,
        (s * (shellLen + 0.16)) / 2,
        0.47,
        0,
      );
      cap.rotation.z = Math.PI / 2;

      const collar = addMesh(
        new THREE.TorusGeometry(0.31, 0.022, 8, 30),
        collarGlow,
        s * (shellLen / 2 + 0.17),
        0.47,
        0,
        true,
      );
      collar.rotation.y = Math.PI / 2;

      addMesh(new THREE.BoxGeometry(0.16, 0.32, 0.24), housing, s * (shellLen / 2 + 0.08), 0.25, 0);
    }

    const rodMat = makeGlow(2.8, 0.42);
    const rod = addMesh(new THREE.CylinderGeometry(0.08, 0.08, shellLen, 14), rodMat, 0, 0.47, 0, true);
    rod.rotation.z = Math.PI / 2;

    const ringMat = makeGlow(2.45);
    const ringGeo = trackGeo(new THREE.TorusGeometry(0.42, 0.024, 8, 42));
    const rings: THREE.Group[] = [];
    for (let i = 0; i < 3; i += 1) {
      const g = new THREE.Group();
      g.position.set((i - 1) * (shellLen / 3), 0.47, 0);
      const torus = new THREE.Mesh(ringGeo, ringMat);
      torus.rotation.y = Math.PI / 2;
      torus.rotation.x = 0.48;
      g.add(torus);
      pivot.add(g);
      rings.push(g);
    }

    animators.push((t) => {
      for (let i = 0; i < rings.length; i += 1) {
        rings[i]!.rotation.x = t * (1.6 + i * 0.48) * (i % 2 === 1 ? -1 : 1);
      }
      const pulse = 0.88 + 0.22 * Math.sin(t * 4.4 + seed);
      rod.scale.set(pulse, 1, pulse);
    });
  } else if (type === 'prism') {
    const housing = makeHousing();
    const glass = makeGlass();
    addBasePlate(housing);

    const bodyLen = length - 0.42;
    const prism = addMesh(new THREE.CylinderGeometry(0.35, 0.35, bodyLen, 3, 1, false), glass, 0, 0.43, 0);
    prism.rotation.z = Math.PI / 2;
    prism.rotation.x = Math.PI / 6;

    const prismEdges = new THREE.LineSegments(trackGeo(new THREE.EdgesGeometry(prism.geometry, 25)), makeLineGlow(2.7));
    prismEdges.position.copy(prism.position);
    prismEdges.rotation.copy(prism.rotation);
    prismEdges.userData.noHolo = true;
    pivot.add(prismEdges);

    const emitterGlow = makeGlow(3.8, 0.35);
    const emitterGeo = trackGeo(new THREE.SphereGeometry(0.062, 12, 8));
    for (const s of [-1, 1]) {
      addMesh(new THREE.BoxGeometry(0.18, 0.5, 0.44), housing, s * (bodyLen / 2 + 0.09), 0.36, 0);
      const lens = new THREE.Mesh(emitterGeo, emitterGlow);
      lens.position.set(s * (bodyLen / 2 - 0.02), 0.43, 0);
      lens.userData.noHolo = true;
      pivot.add(lens);
    }

    const beamMat = makeGlow(3.1, 0.35);
    const beam = addMesh(new THREE.CylinderGeometry(0.032, 0.032, bodyLen, 8), beamMat, 0, 0.43, 0, true);
    beam.rotation.z = Math.PI / 2;

    const pulseMat = makeGlow(3.8, 0.55);
    const pulseGeo = trackGeo(new THREE.SphereGeometry(0.055, 10, 8));
    const pulses: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i += 1) {
      const p = new THREE.Mesh(pulseGeo, pulseMat);
      p.position.set(0, 0.43, 0);
      p.userData.noHolo = true;
      pivot.add(p);
      pulses.push(p);
    }

    animators.push((t) => {
      const flicker = 0.85 + Math.sin(t * 23 + seed) * 0.16 + Math.cos(t * 37) * 0.1;
      beam.scale.set(flicker, 1, flicker);
      for (let i = 0; i < pulses.length; i += 1) {
        const u = (t * 0.92 + i / 3 + seed) % 1;
        pulses[i]!.position.x = (u - 0.5) * bodyLen;
        pulses[i]!.scale.setScalar(0.7 + Math.sin(u * Math.PI) * 0.75);
      }
    });
  } else if (type === 'pulse') {
    const housing = makeHousing();
    addBasePlate(housing);
    addMesh(new THREE.BoxGeometry(length - 0.62, 0.16, 0.38), housing, 0, 0.18, 0);

    const poleX = length / 2 - 0.25;
    const coilMat = makeGlow(2.3);
    const orbMat = makeGlow(3.6, 0.3);
    const towerGeo = trackGeo(new THREE.CylinderGeometry(0.085, 0.135, 0.58, 14));
    const orbGeo = trackGeo(new THREE.SphereGeometry(0.112, 14, 12));

    for (const s of [-1, 1]) {
      const tower = new THREE.Mesh(towerGeo, housing);
      tower.position.set(s * poleX, 0.4, 0);
      pivot.add(tower);

      for (let k = 0; k < 3; k += 1) {
        const ring = addMesh(
          new THREE.TorusGeometry(0.135 - k * 0.012, 0.016, 6, 20),
          coilMat,
          s * poleX,
          0.26 + k * 0.125,
          0,
          true,
        );
        ring.rotation.x = Math.PI / 2;
      }

      const orb = new THREE.Mesh(orbGeo, orbMat);
      orb.position.set(s * poleX, 0.74, 0);
      orb.userData.noHolo = true;
      pivot.add(orb);
    }

    const arcPts = 20;
    const arcLines: THREE.Line[] = [];
    for (let n = 0; n < 2; n += 1) {
      const geo = trackGeo(new THREE.BufferGeometry());
      const posAttr = new THREE.BufferAttribute(new Float32Array(arcPts * 3), 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', posAttr);
      const line = new THREE.Line(geo, makeLineGlow(n === 0 ? 4.0 : 2.3, n === 0 ? 0.5 : 0));
      line.userData.noHolo = true;
      line.frustumCulled = false;
      pivot.add(line);
      arcLines.push(line);
    }

    let arcTimer = 0;
    const updateArcs = () => {
      for (let n = 0; n < arcLines.length; n += 1) {
        const line = arcLines[n]!;
        const posAttr = line.geometry.attributes.position as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const amp = 0.09 + n * 0.055;
        for (let i = 0; i < arcPts; i += 1) {
          const u = i / (arcPts - 1);
          const env = Math.sin(u * Math.PI);
          arr[i * 3] = THREE.MathUtils.lerp(-poleX, poleX, u);
          arr[i * 3 + 1] = 0.74 + env * (0.12 + (Math.random() - 0.5) * amp * 2);
          arr[i * 3 + 2] = env * (Math.random() - 0.5) * amp * 2;
        }
        posAttr.needsUpdate = true;
      }
    };
    updateArcs();

    animators.push((_t, dt) => {
      arcTimer -= dt;
      if (arcTimer <= 0) {
        arcTimer = 0.045;
        updateArcs();
      }
    });
  } else {
    // SPARK BEACON — hex emitter pad + translucent floating crystal with glowing inner core
    const housing = makeHousing();
    const glass = makeGlass();

    addMesh(new THREE.CylinderGeometry(0.29, 0.36, 0.15, 6), housing, 0, 0.075, 0);
    const baseRing = addMesh(new THREE.TorusGeometry(0.29, 0.02, 6, 30), makeGlow(2.6), 0, 0.165, 0, true);
    baseRing.rotation.x = Math.PI / 2;

    const crystalGroup = new THREE.Group();
    crystalGroup.position.y = 0.58;

    const shellGeo = trackGeo(new THREE.OctahedronGeometry(0.25, 0));
    const shell = new THREE.Mesh(shellGeo, glass);
    shell.scale.y = 1.5;

    const edges = new THREE.LineSegments(trackGeo(new THREE.EdgesGeometry(shellGeo)), makeLineGlow(3.4));
    edges.scale.y = 1.5;
    edges.userData.noHolo = true;

    const core = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.088, 0)), makeGlow(4.0, 0.48));
    core.scale.y = 1.5;
    core.userData.noHolo = true;

    crystalGroup.add(shell, edges, core);
    pivot.add(crystalGroup);

    animators.push((t) => {
      crystalGroup.rotation.y = t * 1.45 + seed;
      crystalGroup.position.y = 0.58 + Math.sin(t * 2.4 + seed) * 0.06;
    });
  }

  let currentMode: ResonatorVisualMode = initialMode;
  let bounceY = 0;
  let bounceVel = 0;

  const applyGlowColors = (time: number) => {
    let damagePulse = 1;
    if (handle.damage > 0) {
      const glitch = Math.sin(time * 31 + seed) * Math.sin(time * 17.3 + seed * 2);
      if (glitch > 0.55 - handle.damage * 0.42) {
        damagePulse = 0.22;
      }
    }

    const modeScale = MODE_GLOW_SCALE[currentMode];
    const flashMix = Math.min(1, handle.flash);
    for (let i = 0; i < glows.length; i += 1) {
      const g = glows[i]!;
      SCRATCH_BASE.copy(accentColor);
      if (g.whiteMix > 0) {
        SCRATCH_BASE.lerp(PURE_WHITE, g.whiteMix);
      }
      SCRATCH_COLOR.copy(SCRATCH_BASE).multiplyScalar(g.k * modeScale * damagePulse);
      if (flashMix > 0.01) {
        SCRATCH_COLOR.lerp(WHITE_HDR, flashMix);
      }
      g.mat.color.copy(SCRATCH_COLOR);
    }

    const emissiveScalar = Math.min(1, handle.flash) * 2.4;
    for (let i = 0; i < housings.length; i += 1) {
      housings[i]!.emissive.setScalar(emissiveScalar);
    }
  };

  const applyModePalette = (mode: ResonatorVisualMode): void => {
    const next = PALETTES[mode];
    accentColor.setHex(next.accent);
    for (const h of housings) {
      h.color.setHex(next.housing);
      h.transparent = next.transparent;
      h.opacity = next.hullOpacity;
    }
    for (const g of glasses) {
      g.color.copy(accentColor).multiplyScalar(0.42);
      g.emissive.copy(accentColor).multiplyScalar(0.14);
      g.opacity = next.glassOpacity;
    }
    for (const g of glows) {
      if (g.mat instanceof THREE.MeshBasicMaterial) {
        g.mat.transparent = next.transparent;
        g.mat.opacity = next.transparent ? 0.88 : 1;
      } else {
        g.mat.opacity = next.transparent ? 0.82 : 1;
      }
    }
  };

  const handle: AnimatedResonatorHandle = {
    id,
    type,
    size,
    group,
    pivot,
    targetYaw: 0,
    currentYaw: 0,
    targetPosition: new THREE.Vector3(),
    baseY: 0,
    flash: 0,
    shake: 0,
    damage: 0,
    setMode(mode) {
      if (mode === currentMode) return;
      currentMode = mode;
      appliedThemeRev = resonatorThemeRevision;
      applyModePalette(mode);
      applyGlowColors(0);
    },
    setDamage(fraction) {
      handle.damage = Math.max(0, Math.min(1, fraction));
    },
    triggerFlash(intensity = 1) {
      handle.flash = Math.max(handle.flash, intensity);
    },
    triggerRotateFlash() {
      handle.flash = Math.max(handle.flash, 1.0);
      bounceVel = Math.max(bounceVel, 3.4);
    },
    triggerRejectShake() {
      handle.shake = 1;
    },
    triggerPlaceBounce() {
      bounceY = 0.34;
      bounceVel = -2.2;
      handle.flash = Math.max(handle.flash, 0.85);
    },
    update(time, dt) {
      let diff = handle.targetYaw - handle.currentYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      handle.currentYaw += diff * Math.min(1, dt * 16);
      pivot.rotation.y = handle.currentYaw;

      const stiffness = 210;
      const damping = 16;
      bounceVel += (-stiffness * bounceY - damping * bounceVel) * dt;
      bounceY += bounceVel * dt;
      pivot.position.y = Math.max(-0.08, bounceY);

      const moveAlpha = 1 - Math.exp(-dt * 18);
      group.position.x = THREE.MathUtils.lerp(group.position.x, handle.targetPosition.x, moveAlpha);
      group.position.z = THREE.MathUtils.lerp(group.position.z, handle.targetPosition.z, moveAlpha);
      group.position.y = THREE.MathUtils.lerp(group.position.y, handle.targetPosition.y + handle.baseY, moveAlpha);

      if (handle.flash > 0.004) {
        handle.flash *= Math.exp(-dt * 6.0);
      } else {
        handle.flash = 0;
      }

      if (handle.shake > 0.001) {
        handle.shake = Math.max(0, handle.shake - dt * 5.5);
        pivot.position.x = Math.sin(time * 58) * 0.14 * handle.shake;
        pivot.rotation.z = Math.sin(time * 58) * 0.12 * handle.shake;
      } else {
        pivot.position.x = 0;
        pivot.rotation.z = 0;
      }

      if (appliedThemeRev !== resonatorThemeRevision) {
        appliedThemeRev = resonatorThemeRevision;
        applyModePalette(currentMode);
      }

      applyGlowColors(time);

      for (let i = 0; i < animators.length; i += 1) {
        animators[i]!(time, dt);
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };

  return handle;
}

/**
 * Builds an exact wireframe EdgesGeometry hologram cloned from the real 3D resonator model
 * (hovering above shattered tiles with periodic holographic glitch flickers).
 */
export function createShatteredHologram(resonator: PlacedResonator, colorHex: number): {
  group: THREE.Group;
  setColor: (nextHex: number) => void;
  update: (time: number, tileLift?: number) => void;
  dispose: () => void;
} {
  const holo = new THREE.Group();
  const center = resonatorCenterLocal(resonator.row, resonator.col, resonator.size, resonator.orientation);
  holo.position.set(center.x, 0.04, center.z);
  holo.rotation.y = orientationToYaw(resonator.orientation);

  const mat = new THREE.LineBasicMaterial({
    color: new THREE.Color(colorHex).multiplyScalar(1.85),
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });

  const edgeGeos: THREE.BufferGeometry[] = [];
  const temp = createResonatorMesh('holo-src', resonator.type, resonator.size, 'magenta');
  temp.group.updateMatrixWorld(true);
  const inv = temp.group.matrixWorld.clone().invert();

  temp.pivot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.userData.noHolo) return;
    const edgeGeo = new THREE.EdgesGeometry(obj.geometry, 20);
    edgeGeos.push(edgeGeo);
    const segs = new THREE.LineSegments(edgeGeo, mat);
    segs.matrixAutoUpdate = false;
    segs.matrix.multiplyMatrices(inv, obj.matrixWorld);
    holo.add(segs);
  });
  temp.dispose();

  const seed = resonator.row * 1.7 + resonator.col * 2.3;

  return {
    group: holo,
    setColor(nextHex: number) {
      mat.color.setHex(nextHex).multiplyScalar(1.85);
    },
    update(time, tileLift = 0) {
      const glitch = Math.sin(time * 13 + seed) > 0.96 ? 0.25 : 1;
      mat.opacity = (0.44 + 0.24 * Math.sin(time * 2.5 + seed)) * glitch;
      holo.position.y = tileLift + 0.05 + Math.sin(time * 1.5 + seed) * 0.035;
    },
    dispose() {
      for (const g of edgeGeos) g.dispose();
      mat.dispose();
    },
  };
}
