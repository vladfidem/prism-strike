import * as THREE from 'three';
import type { Orientation, PlacedResonator, ResonatorType } from '../game/engine.mjs';
import { createContactGlowTexture } from './textures';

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
  flash: number;
  shake: number;
  setMode: (mode: ResonatorVisualMode) => void;
  triggerRotateFlash: () => void;
  triggerRejectShake: () => void;
  triggerPlaceBounce: () => void;
  update: (time: number, dt: number) => void;
  dispose: () => void;
}

const PALETTES: Record<
  ResonatorVisualMode,
  { hull: number; trim: number; core: number; emissiveIntensity: number; opacity: number; transparent: boolean }
> = {
  cyan: {
    hull: 0x0e1d38,
    trim: 0x24e8ff,
    core: 0x7df5ff,
    emissiveIntensity: 0.78,
    opacity: 1,
    transparent: false,
  },
  magenta: {
    hull: 0x2a102f,
    trim: 0xff2d8d,
    core: 0xff85c4,
    emissiveIntensity: 0.82,
    opacity: 1,
    transparent: false,
  },
  valid: {
    hull: 0x13384a,
    trim: 0x3ef8ff,
    core: 0xb8fcff,
    emissiveIntensity: 0.95,
    opacity: 0.64,
    transparent: true,
  },
  invalid: {
    hull: 0x3d1022,
    trim: 0xff3b5c,
    core: 0xff8fa0,
    emissiveIntensity: 1.05,
    opacity: 0.7,
    transparent: true,
  },
};

let sharedContactGlowTex: THREE.CanvasTexture | null = null;
function getContactGlowTexture(): THREE.CanvasTexture {
  if (!sharedContactGlowTex) {
    sharedContactGlowTex = createContactGlowTexture();
  }
  return sharedContactGlowTex;
}

export function orientationToYaw(orientation: Orientation): number {
  return orientation === 'v' ? -Math.PI / 2 : 0;
}

export function resonatorCenterLocal(row: number, col: number, size: number, orientation: Orientation): THREE.Vector3 {
  const halfGrid = 4.5 * TILE_STEP;
  const spanOffset = ((size - 1) * TILE_STEP) / 2;
  const x = col * TILE_STEP - halfGrid + (orientation === 'h' ? spanOffset : 0);
  const z = row * TILE_STEP - halfGrid + (orientation === 'v' ? spanOffset : 0);
  return new THREE.Vector3(x, 0.17, z);
}

function createChamferDeck(length: number, width: number, height: number): THREE.ExtrudeGeometry {
  const hl = length / 2;
  const hw = width / 2;
  const c = Math.min(0.15, hw * 0.42);
  const shape = new THREE.Shape();
  shape.moveTo(-hl + c, -hw);
  shape.lineTo(hl - c, -hw);
  shape.lineTo(hl, -hw + c);
  shape.lineTo(hl, hw - c);
  shape.lineTo(hl - c, hw);
  shape.lineTo(-hl + c, hw);
  shape.lineTo(-hl, hw - c);
  shape.lineTo(-hl, -hw + c);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: 0.042,
    bevelSize: 0.036,
    bevelSegments: 3,
  });
  geom.rotateX(-Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a volumetric crossed-quad 3D energy ribbon along `segments + 1` spine points.
 * Replaces thin aliased 1px WebGL lines with smooth anti-aliased 3D plasma ribbons.
 */
function createArcRibbonGeometry(segments: number): {
  geo: THREE.BufferGeometry;
  updateFromSpine: (spine: Float32Array, radius: number) => void;
} {
  const count = segments + 1;
  // Two perpendicular ribbon sheets (vertical + horizontal cross-section) = 4 vertices per spine sample
  const positions = new Float32Array(count * 4 * 3);
  const indices: number[] = [];

  for (let i = 0; i < segments; i += 1) {
    // Sheet A (offset along Y): vertices 4*i + 0, 4*i + 1
    const a0 = i * 4;
    const a1 = a0 + 1;
    const a2 = (i + 1) * 4;
    const a3 = a2 + 1;
    indices.push(a0, a1, a2, a1, a3, a2);

    // Sheet B (offset along Z): vertices 4*i + 2, 4*i + 3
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

  const updateFromSpine = (spine: Float32Array, radius: number) => {
    for (let i = 0; i < count; i += 1) {
      const u = i / segments;
      const taper = 0.35 + Math.sin(u * Math.PI) * 0.65;
      const r = radius * taper;
      const sx = spine[i * 3]!;
      const sy = spine[i * 3 + 1]!;
      const sz = spine[i * 3 + 2]!;

      const base = i * 12;
      // Vertical ribbon pair
      positions[base] = sx;
      positions[base + 1] = sy - r;
      positions[base + 2] = sz;

      positions[base + 3] = sx;
      positions[base + 4] = sy + r;
      positions[base + 5] = sz;

      // Horizontal ribbon pair
      positions[base + 6] = sx;
      positions[base + 7] = sy;
      positions[base + 8] = sz - r;

      positions[base + 9] = sx;
      positions[base + 10] = sy;
      positions[base + 11] = sz + r;
    }
    posAttr.needsUpdate = true;
  };

  return { geo, updateFromSpine };
}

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
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const hullMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: pal.hull,
      metalness: 0.84,
      roughness: 0.22,
      clearcoat: 0.85,
      clearcoatRoughness: 0.16,
      envMapIntensity: 1.4,
      emissive: pal.trim,
      emissiveIntensity: pal.transparent ? 0.26 : 0.05,
      transparent: pal.transparent,
      opacity: pal.opacity,
    }),
  );

  const trimMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: pal.trim,
      metalness: 0.28,
      roughness: 0.14,
      clearcoat: 0.9,
      clearcoatRoughness: 0.1,
      envMapIntensity: 1.5,
      emissive: pal.trim,
      emissiveIntensity: pal.emissiveIntensity,
      transparent: pal.transparent,
      opacity: pal.transparent ? Math.min(0.92, pal.opacity + 0.25) : 1,
    }),
  );

  const coreMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.05,
      roughness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      emissive: pal.core,
      emissiveIntensity: pal.emissiveIntensity * 1.12,
      transparent: pal.transparent,
      opacity: pal.transparent ? 0.92 : 1,
    }),
  );

  const length = size * TILE_STEP - 0.18;
  const animators: Array<(t: number, dt: number) => void> = [];

  // Grounding neon contact aura underneath the resonator chassis
  const glowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: pal.trim,
      map: getContactGlowTexture(),
      transparent: true,
      opacity: pal.transparent ? 0.16 : 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const contactGlow = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(length + 0.42, type === 'titan' ? 1.24 : 1.1)),
    glowMat,
  );
  contactGlow.rotation.x = -Math.PI / 2;
  contactGlow.position.y = 0.015;
  pivot.add(contactGlow);

  if (type === 'titan') {
    const deck = new THREE.Mesh(trackGeo(createChamferDeck(length, 0.78, 0.17)), hullMat);
    pivot.add(deck);

    for (const side of [-1, 1]) {
      const strip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(length * 0.82, 0.06, 0.06)), trimMat);
      strip.position.set(0, 0.17, side * 0.37);
      pivot.add(strip);
    }

    for (const end of [-1, 1]) {
      const pylon = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.42, 0.66)), hullMat);
      pylon.position.set(end * (length / 2 - 0.34), 0.34, 0);
      pivot.add(pylon);

      const cap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.08, 0.5)), trimMat);
      cap.position.set(end * (length / 2 - 0.34), 0.56, 0);
      pivot.add(cap);
    }

    const rod = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.115, 0.115, length - 0.95, 24)),
      coreMat,
    );
    rod.rotation.z = Math.PI / 2;
    rod.position.y = 0.44;
    pivot.add(rod);

    const auraMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: pal.trim,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const aura = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.19, 0.19, length - 1.05, 24)), auraMat);
    aura.rotation.z = Math.PI / 2;
    aura.position.y = 0.44;
    pivot.add(aura);

    const ringOffsets = [-0.88, 0, 0.88];
    const rings = ringOffsets.map((rx, idx) => {
      const radius = idx === 1 ? 0.43 : 0.33;
      const ring = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(radius, 0.036, 14, 38)), trimMat);
      ring.position.set(rx, 0.44, 0);
      ring.rotation.y = Math.PI / 2;
      pivot.add(ring);
      return ring;
    });

    animators.push((t) => {
      const pulse = 1 + Math.sin(t * 5.2) * 0.13;
      rod.scale.set(pulse, 1, pulse);
      aura.scale.set(1 + Math.sin(t * 5.2 + 0.6) * 0.24, 1, 1 + Math.sin(t * 5.2 + 0.6) * 0.24);
      rings[0]!.rotation.x = t * 1.9;
      rings[0]!.rotation.y = Math.PI / 2 + Math.sin(t * 1.1) * 0.35;
      rings[1]!.rotation.x = -t * 2.4;
      rings[1]!.rotation.z = t * 1.25;
      rings[2]!.rotation.x = t * 1.9 + 1.4;
      rings[2]!.rotation.y = Math.PI / 2 - Math.sin(t * 1.1) * 0.35;
      auraMat.color.copy(trimMat.color);
    });
  } else if (type === 'prism') {
    const deck = new THREE.Mesh(trackGeo(createChamferDeck(length, 0.7, 0.14)), hullMat);
    pivot.add(deck);

    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(length - 0.36, 0.14, 0.1)), hullMat);
      rail.position.set(0, 0.24, side * 0.28);
      pivot.add(rail);
      const glow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(length - 0.56, 0.04, 0.04)), trimMat);
      glow.position.set(0, 0.32, side * 0.28);
      pivot.add(glow);
    }

    for (const end of [-1, 1]) {
      const housing = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.18, 0.27, 0.38, 12)), hullMat);
      housing.position.set(end * (length / 2 - 0.26), 0.34, 0);
      pivot.add(housing);

      const lens = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.16, 0.032, 12, 28)), trimMat);
      lens.rotation.y = Math.PI / 2;
      lens.position.set(end * (length / 2 - 0.44), 0.42, 0);
      pivot.add(lens);
    }

    const beam = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.058, 0.058, length - 0.72, 18)), coreMat);
    beam.rotation.z = Math.PI / 2;
    beam.position.y = 0.42;
    pivot.add(beam);

    const prismCrystal = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.28, 0)), trimMat);
    prismCrystal.position.set(0, 0.44, 0);
    prismCrystal.scale.set(1.25, 0.95, 0.95);
    pivot.add(prismCrystal);

    animators.push((t) => {
      prismCrystal.rotation.x = t * 2.1;
      prismCrystal.rotation.y = t * 1.4;
      const flicker = 0.85 + Math.sin(t * 14) * 0.18 + Math.cos(t * 23) * 0.08;
      beam.scale.set(flicker, 1, flicker);
    });
  } else if (type === 'pulse') {
    const deck = new THREE.Mesh(trackGeo(createChamferDeck(length, 0.68, 0.14)), hullMat);
    pivot.add(deck);

    const poleX = length / 2 - 0.36;
    for (const end of [-1, 1]) {
      const base = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.26, 0.42, 16)), hullMat);
      base.position.set(end * poleX, 0.34, 0);
      pivot.add(base);

      for (const ry of [0.28, 0.44]) {
        const coil = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.24, 0.028, 12, 28)), trimMat);
        coil.rotation.x = Math.PI / 2;
        coil.position.set(end * poleX, ry, 0);
        pivot.add(coil);
      }

      const orb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.118, 18, 18)), coreMat);
      orb.position.set(end * poleX, 0.6, 0);
      pivot.add(orb);
    }

    // Volumetric 3D energy ribbon arcs between the two capacitor poles
    const segments = 12;
    const spine1 = new Float32Array((segments + 1) * 3);
    const spine2 = new Float32Array((segments + 1) * 3);
    const ribbon1 = createArcRibbonGeometry(segments);
    const ribbon2 = createArcRibbonGeometry(segments);
    trackGeo(ribbon1.geo);
    trackGeo(ribbon2.geo);

    const arcMat1 = trackMat(
      new THREE.MeshBasicMaterial({
        color: pal.core,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const arcMat2 = trackMat(
      new THREE.MeshBasicMaterial({
        color: pal.trim,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    pivot.add(new THREE.Mesh(ribbon1.geo, arcMat1));
    pivot.add(new THREE.Mesh(ribbon2.geo, arcMat2));

    const midGlow = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.095, 0)), coreMat);
    midGlow.position.set(0, 0.6, 0);
    pivot.add(midGlow);

    let arcTimer = 0;
    const updateArc = (spine: Float32Array, updateRibbon: (s: Float32Array, r: number) => void, jitter: number, radius: number) => {
      for (let i = 0; i <= segments; i += 1) {
        const u = i / segments;
        const envelope = Math.sin(u * Math.PI);
        spine[i * 3] = THREE.MathUtils.lerp(-poleX, poleX, u);
        spine[i * 3 + 1] = 0.6 + (Math.random() - 0.5) * jitter * envelope;
        spine[i * 3 + 2] = (Math.random() - 0.5) * jitter * envelope;
      }
      updateRibbon(spine, radius);
    };
    updateArc(spine1, ribbon1.updateFromSpine, 0.22, 0.022);
    updateArc(spine2, ribbon2.updateFromSpine, 0.34, 0.032);

    animators.push((t, dt) => {
      arcTimer += dt;
      if (arcTimer >= 0.048) {
        arcTimer = 0;
        updateArc(spine1, ribbon1.updateFromSpine, 0.22, 0.022);
        updateArc(spine2, ribbon2.updateFromSpine, 0.34, 0.032);
      }
      midGlow.rotation.y = t * 5;
      midGlow.scale.setScalar(0.8 + Math.sin(t * 19) * 0.32);
      arcMat1.color.copy(coreMat.emissive);
      arcMat2.color.copy(trimMat.color);
    });
  } else {
    // SPARK BEACON — floating crystal above hexagonal emitter pad
    const pad = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.32, 0.38, 0.16, 6)), hullMat);
    pad.position.y = 0.1;
    pivot.add(pad);

    const halo = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.32, 0.028, 12, 6)), trimMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 0.22;
    pivot.add(halo);

    const crystal = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.24, 0)), coreMat);
    crystal.scale.set(0.82, 1.55, 0.82);
    crystal.position.y = 0.55;
    pivot.add(crystal);

    const orbitRing = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.29, 0.022, 12, 32)), trimMat);
    orbitRing.position.y = 0.55;
    pivot.add(orbitRing);

    animators.push((t) => {
      const bob = Math.sin(t * 3.8) * 0.065;
      crystal.position.y = 0.56 + bob;
      crystal.rotation.y = t * 2.2;
      orbitRing.position.y = 0.56 + bob;
      orbitRing.rotation.x = Math.PI / 3 + Math.sin(t * 2.1) * 0.25;
      orbitRing.rotation.y = -t * 2.8;
      halo.rotation.z = t * 0.9;
    });
  }

  let currentMode: ResonatorVisualMode = initialMode;
  let bounceY = 0;
  let bounceVel = 0;
  let baseEmissive = pal.emissiveIntensity;
  const white = new THREE.Color(0xffffff);
  const trimBase = new THREE.Color(pal.trim);
  const coreBase = new THREE.Color(pal.core);

  const handle: AnimatedResonatorHandle = {
    id,
    type,
    size,
    group,
    pivot,
    targetYaw: 0,
    currentYaw: 0,
    targetPosition: new THREE.Vector3(),
    flash: 0,
    shake: 0,
    setMode(mode) {
      if (mode === currentMode) return;
      currentMode = mode;
      const next = PALETTES[mode];
      baseEmissive = next.emissiveIntensity;
      trimBase.setHex(next.trim);
      coreBase.setHex(next.core);
      hullMat.color.setHex(next.hull);
      hullMat.emissive.setHex(next.trim);
      hullMat.emissiveIntensity = next.transparent ? 0.28 : 0.06;
      hullMat.transparent = next.transparent;
      hullMat.opacity = next.opacity;
      trimMat.color.setHex(next.trim);
      trimMat.emissive.setHex(next.trim);
      trimMat.transparent = next.transparent;
      trimMat.opacity = next.transparent ? Math.min(0.92, next.opacity + 0.25) : 1;
      coreMat.emissive.setHex(next.core);
      coreMat.transparent = next.transparent;
      coreMat.opacity = next.transparent ? 0.92 : 1;
      glowMat.color.setHex(next.trim);
      glowMat.opacity = next.transparent ? 0.16 : 0.22;
    },
    triggerRotateFlash() {
      handle.flash = 1;
      bounceVel = Math.max(bounceVel, 3.4);
    },
    triggerRejectShake() {
      handle.shake = 1;
    },
    triggerPlaceBounce() {
      bounceY = 0.34;
      bounceVel = -2.2;
      handle.flash = 0.85;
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

      group.position.lerp(handle.targetPosition, Math.min(1, dt * 20));

      if (handle.flash > 0.001) {
        handle.flash = Math.max(0, handle.flash - dt * 4.5);
        trimMat.emissive.copy(trimBase).lerp(white, handle.flash * 0.75);
        trimMat.emissiveIntensity = baseEmissive + handle.flash * 1.8;
        coreMat.emissiveIntensity = baseEmissive * 1.12 + handle.flash * 2.0;
      } else {
        trimMat.emissive.copy(trimBase);
        trimMat.emissiveIntensity = baseEmissive;
        coreMat.emissiveIntensity = baseEmissive * 1.12;
      }

      if (handle.shake > 0.001) {
        handle.shake = Math.max(0, handle.shake - dt * 5.5);
        pivot.position.x = Math.sin(time * 58) * 0.14 * handle.shake;
        pivot.rotation.z = Math.sin(time * 58) * 0.12 * handle.shake;
      } else {
        pivot.position.x = 0;
        pivot.rotation.z = 0;
      }

      glowMat.opacity = (PALETTES[currentMode].transparent ? 0.14 : 0.21) + Math.sin(time * 3.4) * 0.035;

      for (const fn of animators) {
        fn(time, dt);
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };

  return handle;
}

export function createShatteredHologram(resonator: PlacedResonator, colorHex: number): {
  group: THREE.Group;
  update: (time: number) => void;
  dispose: () => void;
} {
  const group = new THREE.Group();
  const center = resonatorCenterLocal(resonator.row, resonator.col, resonator.size, resonator.orientation);
  group.position.set(center.x, 0.24, center.z);
  group.rotation.y = orientationToYaw(resonator.orientation);

  const length = resonator.size * TILE_STEP - 0.16;
  const height = resonator.type === 'titan' ? 0.56 : resonator.type === 'spark' ? 0.62 : 0.44;
  const width = resonator.type === 'titan' ? 0.78 : 0.68;

  const boxGeo = new THREE.BoxGeometry(length, height, width);
  const edgesGeo = new THREE.EdgesGeometry(boxGeo);
  boxGeo.dispose();

  const lineMat = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const wireframe = new THREE.LineSegments(edgesGeo, lineMat);
  wireframe.position.y = height / 2;
  group.add(wireframe);

  const innerGeo =
    resonator.type === 'spark'
      ? new THREE.OctahedronGeometry(0.24, 0)
      : resonator.type === 'titan'
        ? new THREE.TorusGeometry(0.36, 0.05, 8, 18)
        : new THREE.CylinderGeometry(0.11, 0.11, Math.max(0.4, length - 0.5), 8);
  const innerEdges = new THREE.EdgesGeometry(innerGeo);
  innerGeo.dispose();

  const innerMat = new THREE.LineBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.36,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const innerWire = new THREE.LineSegments(innerEdges, innerMat);
  innerWire.position.y = height / 2 + 0.04;
  if (resonator.type === 'prism' || resonator.type === 'pulse') {
    innerWire.rotation.z = Math.PI / 2;
  } else if (resonator.type === 'titan') {
    innerWire.rotation.y = Math.PI / 2;
  }
  group.add(innerWire);

  return {
    group,
    update(time) {
      const flicker = 0.55 + Math.sin(time * 9 + resonator.row * 1.7 + resonator.col) * 0.16;
      lineMat.opacity = flicker;
      innerMat.opacity = flicker * 0.48;
      group.position.y = 0.22 + Math.sin(time * 2.4 + resonator.col) * 0.025;
    },
    dispose() {
      edgesGeo.dispose();
      innerEdges.dispose();
      lineMat.dispose();
      innerMat.dispose();
    },
  };
}
