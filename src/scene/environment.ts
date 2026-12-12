import * as THREE from 'three';
import type { ResolvedQualityProfile } from './quality';
import { createSoftParticleTexture } from './textures';

export interface ArenaEnvironment {
  envMap: THREE.Texture;
  horizonGrid: THREE.Mesh;
  bokehPoints: THREE.Points;
  update: (
    time: number,
    selfBoardPos: THREE.Vector3,
    enemyBoardPos: THREE.Vector3,
    reducedMotion: boolean,
  ) => void;
  applyQuality: (renderer: THREE.WebGLRenderer, profile: ResolvedQualityProfile) => void;
  rebuildEnvMap: (renderer: THREE.WebGLRenderer) => void;
  dispose: () => void;
}

function buildNeonStudioEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x050916);

  const panels: Array<{
    pos: [number, number, number];
    rot: [number, number, number];
    scale: [number, number, number];
    color: [number, number, number];
  }> = [
    // Cool overhead studio softbox
    { pos: [0, 12, 2], rot: [Math.PI / 2, 0, 0], scale: [18, 12, 1], color: [1.5, 2.0, 2.9] },
    // Cyan key rim panel (left / self side)
    { pos: [-13, 4.5, 2], rot: [0, Math.PI / 2, 0], scale: [14, 7, 1], color: [0.35, 2.7, 3.1] },
    // Magenta key rim panel (right / enemy side)
    { pos: [13, 4.5, -1], rot: [0, -Math.PI / 2, 0], scale: [14, 7, 1], color: [3.1, 0.35, 1.55] },
    // Crisp rear horizon accent strip
    { pos: [0, 3.5, -14], rot: [0, 0, 0], scale: [24, 2.2, 1], color: [0.85, 1.25, 2.4] },
    // Subtle warm solar specular kicker for golden highlights
    { pos: [3, 9, 10], rot: [Math.PI / 3, 0, 0], scale: [6, 1.8, 1], color: [1.8, 1.45, 0.55] },
    // Deep indigo bounce floor
    { pos: [0, -8, 0], rot: [-Math.PI / 2, 0, 0], scale: [30, 30, 1], color: [0.06, 0.1, 0.24] },
  ];

  const planeGeo = new THREE.PlaneGeometry(1, 1);
  const mats: THREE.Material[] = [];

  for (const p of panels) {
    const c = new THREE.Color();
    c.setRGB(p.color[0], p.color[1], p.color[2]);
    const mat = new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide });
    mats.push(mat);
    const mesh = new THREE.Mesh(planeGeo, mat);
    mesh.position.set(p.pos[0], p.pos[1], p.pos[2]);
    mesh.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
    mesh.scale.set(p.scale[0], p.scale[1], p.scale[2]);
    envScene.add(mesh);
  }

  const rt = pmrem.fromScene(envScene, 0.04);
  planeGeo.dispose();
  for (const m of mats) m.dispose();
  pmrem.dispose();

  return rt.texture;
}

const HORIZON_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const HORIZON_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec2 uSelfCenter;
  uniform vec2 uEnemyCenter;
  varying vec3 vWorldPos;

  float gridLine(vec2 p, float scale, float width) {
    vec2 coord = p / scale;
    vec2 grid = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), vec2(0.0001));
    float line = min(grid.x, grid.y);
    return 1.0 - min(line / width, 1.0);
  }

  void main() {
    vec2 xz = vWorldPos.xz;
    float dist = length(xz);
    float radialFade = smoothstep(56.0, 7.5, dist);
    if (radialFade <= 0.002) discard;

    float minor = gridLine(xz, 1.04, 1.05) * 0.26;
    float major = gridLine(xz, 5.2, 1.35) * 0.58;
    float lines = clamp(minor + major, 0.0, 1.0);

    // Dual arena glow pools beneath self (cyan) and enemy (magenta) boards
    float dSelf = length(xz - uSelfCenter);
    float dEnemy = length(xz - uEnemyCenter);
    float selfGlow = exp(-dSelf * 0.135);
    float enemyGlow = exp(-dEnemy * 0.135);

    vec3 baseLine = vec3(0.14, 0.30, 0.56);
    vec3 cyanTint = vec3(0.18, 0.94, 1.0);
    vec3 magentaTint = vec3(1.0, 0.18, 0.56);

    // Subtle slow radial telemetry pulse
    float pulseRadius = mod(uTime * 3.8, 38.0);
    float pulseBand = exp(-pow((dist - pulseRadius) * 0.36, 2.0)) * 0.34;

    vec3 gridCol = baseLine
      + cyanTint * (selfGlow * 0.72)
      + magentaTint * (enemyGlow * 0.72)
      + vec3(0.45, 0.78, 1.0) * pulseBand;

    // Soft ambient deck reflection pool between grid lines
    vec3 floorGlow = cyanTint * (selfGlow * 0.085) + magentaTint * (enemyGlow * 0.085);

    vec3 finalCol = gridCol * lines + floorGlow;
    float alpha = clamp((lines * 0.72 + (selfGlow + enemyGlow) * 0.18) * radialFade, 0.0, 0.92);

    gl_FragColor = vec4(finalCol, alpha);
  }
`;

function createBokehGeometry(count: number): THREE.BufferGeometry {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const c1 = new THREE.Color(0x2ef2ff);
  const c2 = new THREE.Color(0xff2d8d);
  const c3 = new THREE.Color(0xb8d8ff);
  const c4 = new THREE.Color(0xffd644);

  // Deterministic pseudo-random distribution for clean visual balance
  let seed = 9001;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = (rnd() - 0.5) * 62;
    positions[i * 3 + 1] = -2.1 + rnd() * 14.5;
    positions[i * 3 + 2] = (rnd() - 0.5) * 48;
    const pick = i % 11 === 0 ? c4 : i % 5 === 0 ? c1 : i % 7 === 0 ? c2 : c3;
    colors[i * 3] = pick.r;
    colors[i * 3 + 1] = pick.g;
    colors[i * 3 + 2] = pick.b;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

export function createArenaEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  profile: ResolvedQualityProfile,
): ArenaEnvironment {
  let envMap = buildNeonStudioEnvMap(renderer);
  scene.environment = envMap;
  scene.environmentIntensity = 0.95;

  const gridGeo = new THREE.PlaneGeometry(124, 124);
  gridGeo.rotateX(-Math.PI / 2);
  const gridMat = new THREE.ShaderMaterial({
    vertexShader: HORIZON_VERT,
    fragmentShader: HORIZON_FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSelfCenter: { value: new THREE.Vector2(-7.05, 0.5) },
      uEnemyCenter: { value: new THREE.Vector2(7.05, -0.5) },
    },
  });
  const horizonGrid = new THREE.Mesh(gridGeo, gridMat);
  horizonGrid.position.y = -2.45;
  horizonGrid.renderOrder = -1;
  scene.add(horizonGrid);

  const particleTex = createSoftParticleTexture();
  let bokehGeo = createBokehGeometry(profile.starCount);
  const bokehMat = new THREE.PointsMaterial({
    size: 0.34,
    map: particleTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const bokehPoints = new THREE.Points(bokehGeo, bokehMat);
  scene.add(bokehPoints);

  let currentStarCount = profile.starCount;

  return {
    get envMap() {
      return envMap;
    },
    horizonGrid,
    bokehPoints,
    update(time, selfBoardPos, enemyBoardPos, reducedMotion) {
      gridMat.uniforms.uTime!.value = reducedMotion ? 0 : time;
      (gridMat.uniforms.uSelfCenter!.value as THREE.Vector2).set(selfBoardPos.x, selfBoardPos.z);
      (gridMat.uniforms.uEnemyCenter!.value as THREE.Vector2).set(enemyBoardPos.x, enemyBoardPos.z);
      if (!reducedMotion) {
        bokehPoints.rotation.y = time * 0.015;
        bokehPoints.position.y = Math.sin(time * 0.35) * 0.14;
      }
    },
    applyQuality(_renderer, nextProfile) {
      if (nextProfile.starCount !== currentStarCount) {
        currentStarCount = nextProfile.starCount;
        const nextGeo = createBokehGeometry(nextProfile.starCount);
        bokehPoints.geometry = nextGeo;
        bokehGeo.dispose();
        bokehGeo = nextGeo;
      }
    },
    rebuildEnvMap(r) {
      const old = envMap;
      envMap = buildNeonStudioEnvMap(r);
      scene.environment = envMap;
      old.dispose();
    },
    dispose() {
      scene.environment = null;
      envMap.dispose();
      gridGeo.dispose();
      gridMat.dispose();
      bokehGeo.dispose();
      bokehMat.dispose();
      particleTex.dispose();
      scene.remove(horizonGrid, bokehPoints);
    },
  };
}
