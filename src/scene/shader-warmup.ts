import * as THREE from 'three';
import type { PlacedResonator, ResonatorType } from '../game/engine.mjs';
import {
  createResonatorMesh,
  createShatteredHologram,
  type AnimatedResonatorHandle,
} from './resonator-meshes';
import { createPlasmaColumnMaterial } from './vfx';

const WARMUP_SPECS: ReadonlyArray<{ type: ResonatorType; size: number }> = [
  { type: 'titan', size: 4 },
  { type: 'prism', size: 3 },
  { type: 'pulse', size: 2 },
  { type: 'spark', size: 1 },
];

/**
 * Pre-compiles combat, VFX, scan, and resonator shader variants in the background using
 * Three.js's `compileAsync(..., mainScene)` (`KHR_parallel_shader_compile`).
 * Eliminates first-shot, first-scan, and first-shatter shader compilation stalls on iOS Safari.
 */
export async function warmArenaShaders(
  renderer: THREE.WebGLRenderer,
  mainScene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  isCancelled: () => boolean,
): Promise<void> {
  if (isCancelled()) return;

  const warmupGroup = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const resonatorHandles: AnimatedResonatorHandle[] = [];
  const extraDisposers: Array<() => void> = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  try {
    const unitPlane = trackGeo(new THREE.PlaneGeometry(0.1, 0.1));
    const unitBox = trackGeo(new THREE.BoxGeometry(0.1, 0.1, 0.1));
    const unitEdges = trackGeo(new THREE.EdgesGeometry(unitBox));

    // 1. Miss ring / dot / cleared diamond additive single-sided MeshBasic (both standard & instanced)
    const additiveSingleMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x3d63ff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    warmupGroup.add(new THREE.Mesh(unitPlane, additiveSingleMat));
    const additiveInstanced = new THREE.InstancedMesh(unitPlane, additiveSingleMat, 1);
    additiveInstanced.setMatrixAt(0, new THREE.Matrix4());
    extraDisposers.push(() => additiveInstanced.dispose());
    warmupGroup.add(additiveInstanced);

    // 2. Ember flame, shockwave ring, parabolic beam additive DoubleSide MeshBasic
    const additiveDoubleMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff8a3d,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
        side: THREE.DoubleSide,
      }),
    );
    warmupGroup.add(new THREE.Mesh(unitPlane, additiveDoubleMat));

    // 3. Plasma impact column custom GLSL ShaderMaterial
    const plasmaMat = trackMat(createPlasmaColumnMaterial(0xff3355));
    warmupGroup.add(new THREE.Mesh(unitPlane, plasmaMat));

    // 4. Instanced crystal shards with instanceColor
    const shardMat = trackMat(
      new THREE.MeshBasicMaterial({
        side: THREE.DoubleSide,
        toneMapped: false,
        fog: false,
      }),
    );
    const shardMesh = new THREE.InstancedMesh(unitPlane, shardMat, 1);
    shardMesh.setMatrixAt(0, new THREE.Matrix4());
    shardMesh.setColorAt(0, new THREE.Color(0xffffff));
    warmupGroup.add(shardMesh);

    // 5. ECHO SCAN wireframe box + textured badge
    const scanLineMat = trackMat(
      new THREE.LineBasicMaterial({
        color: 0x7dfff0,
        transparent: true,
        opacity: 1,
        toneMapped: false,
      }),
    );
    warmupGroup.add(new THREE.LineSegments(unitEdges, scanLineMat));

    const badgeTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    badgeTex.needsUpdate = true;
    textures.push(badgeTex);
    const badgeMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: badgeTex,
        transparent: true,
        opacity: 0.94,
        depthWrite: false,
      }),
    );
    warmupGroup.add(new THREE.Mesh(unitPlane, badgeMat));

    // 6. All resonator types in both opaque (cyan) and translucent preview (valid) variants
    for (const spec of WARMUP_SPECS) {
      const solid = createResonatorMesh(`warm-solid-${spec.type}`, spec.type, spec.size, 'cyan');
      const preview = createResonatorMesh(`warm-preview-${spec.type}`, spec.type, spec.size, 'valid');
      resonatorHandles.push(solid, preview);
      warmupGroup.add(solid.group, preview.group);
    }

    // 7. Shattered hologram additive LineSegments
    const dummyResonator: PlacedResonator = {
      id: 'warm-holo',
      type: 'spark',
      size: 1,
      row: 0,
      col: 0,
      orientation: 'h',
    };
    const holo = createShatteredHologram(dummyResonator, 0xff2bd6);
    extraDisposers.push(() => holo.dispose());
    warmupGroup.add(holo.group);

    warmupGroup.traverse((obj) => {
      obj.frustumCulled = false;
    });

    if (typeof renderer.compileAsync === 'function') {
      await renderer.compileAsync(warmupGroup, camera, mainScene);
    } else {
      renderer.compile(warmupGroup, camera, mainScene);
    }
  } catch {
    // Non-fatal: fallback to lazy on-demand compilation if context lost during warmup
  } finally {
    for (const h of resonatorHandles) h.dispose();
    for (const fn of extraDisposers) fn();
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
  }
}
