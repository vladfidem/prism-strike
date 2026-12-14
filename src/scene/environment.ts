import * as THREE from 'three';
import type { ResolvedQualityProfile } from './quality';
import { createSoftParticleTexture } from './textures';

export interface ArenaEnvironment {
  envMap: THREE.Texture;
  horizonGrid: THREE.Mesh;
  bokehPoints: THREE.Points;
  update: (
    time: number,
    dt: number,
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
  envScene.background = new THREE.Color(0x05030c);

  const panels: Array<{
    pos: [number, number, number];
    rot: [number, number, number];
    scale: [number, number, number];
    color: [number, number, number];
  }> = [
    // Cool overhead studio softbox
    { pos: [0, 12, 2], rot: [Math.PI / 2, 0, 0], scale: [18, 12, 1], color: [1.3, 1.8, 2.7] },
    // Cyan key rim panel (left / self side)
    { pos: [-13, 4.5, 2], rot: [0, Math.PI / 2, 0], scale: [14, 7, 1], color: [0.25, 2.6, 3.0] },
    // Magenta key rim panel (right / enemy side)
    { pos: [13, 4.5, -1], rot: [0, -Math.PI / 2, 0], scale: [14, 7, 1], color: [3.0, 0.25, 1.85] },
    // Crisp rear horizon accent strip
    { pos: [0, 3.5, -14], rot: [0, 0, 0], scale: [24, 2.2, 1], color: [0.75, 1.15, 2.3] },
    // Deep indigo bounce floor
    { pos: [0, -8, 0], rot: [-Math.PI / 2, 0, 0], scale: [30, 30, 1], color: [0.05, 0.06, 0.18] },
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

  float gridLine(vec2 p, float scale, float coreWidth, float glowWidth) {
    vec2 coord = p / scale;
    vec2 fw = max(fwidth(coord), vec2(0.0005));
    vec2 grid = abs(fract(coord - 0.5) - 0.5) / fw;
    // Fade each axis smoothly before hitting Nyquist (fw >= 0.5) to eliminate horizon moire
    vec2 moireFade = 1.0 - smoothstep(vec2(0.28), vec2(0.72), fw);
    vec2 core = (1.0 - smoothstep(vec2(0.0), vec2(coreWidth), grid)) * moireFade;
    vec2 halo = (1.0 - smoothstep(vec2(0.0), vec2(glowWidth), grid)) * (0.35 * moireFade);
    return clamp(max(core.x + halo.x, core.y + halo.y), 0.0, 1.25);
  }

  void main() {
    vec2 xz = vWorldPos.xz;
    float dist = length(xz);
    float radialFade = smoothstep(58.0, 8.0, dist);
    if (radialFade <= 0.002) discard;

    float minor = gridLine(xz, 1.85, 1.15, 3.2) * 0.28;
    float major = gridLine(xz, 5.55, 1.45, 4.4) * 0.62;
    float lines = clamp(minor + major, 0.0, 1.2);

    // Subtle spatial cyan-to-magenta gradient plus board glow pools
    float dSelf = length(xz - uSelfCenter);
    float dEnemy = length(xz - uEnemyCenter);
    float selfGlow = exp(-dSelf * 0.14);
    float enemyGlow = exp(-dEnemy * 0.14);

    vec3 cyanTint = vec3(0.07, 0.94, 1.0);
    vec3 magentaTint = vec3(1.0, 0.18, 0.86);
    vec3 baseGrad = mix(cyanTint, magentaTint, smoothstep(-18.0, 18.0, xz.x));

    float pulse = 0.72 + 0.28 * sin(dist * 0.32 - uTime * 1.35);
    vec3 gridCol = baseGrad * (0.48 * pulse)
      + cyanTint * (selfGlow * 0.58)
      + magentaTint * (enemyGlow * 0.58);

    vec3 floorGlow = cyanTint * (selfGlow * 0.05) + magentaTint * (enemyGlow * 0.05);
    vec3 finalCol = (gridCol * lines + floorGlow) * radialFade;

    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

function createDustGeometry(count: number): { geo: THREE.BufferGeometry; speeds: Float32Array } {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const c1 = new THREE.Color(0x12f2ff);
  const c2 = new THREE.Color(0xff2bd6);
  const tmp = new THREE.Color();

  let seed = 9001;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = (rnd() - 0.5) * 62;
    positions[i * 3 + 1] = -2.8 + rnd() * 14.5;
    positions[i * 3 + 2] = (rnd() - 0.5) * 50;
    speeds[i] = 0.12 + (i % 7) * 0.032;
    tmp.copy(c1).lerp(c2, rnd());
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return { geo, speeds };
}

export function createArenaEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  profile: ResolvedQualityProfile,
): ArenaEnvironment {
  let envMap = buildNeonStudioEnvMap(renderer);
  scene.environment = envMap;
  scene.environmentIntensity = 0.72;

  const gridGeo = new THREE.PlaneGeometry(148, 148);
  gridGeo.rotateX(-Math.PI / 2);
  const gridMat = new THREE.ShaderMaterial({
    vertexShader: HORIZON_VERT,
    fragmentShader: HORIZON_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uSelfCenter: { value: new THREE.Vector2(-7.25, 0) },
      uEnemyCenter: { value: new THREE.Vector2(7.25, 0) },
    },
  });
  const horizonGrid = new THREE.Mesh(gridGeo, gridMat);
  horizonGrid.position.y = -3.0;
  horizonGrid.renderOrder = -1;
  scene.add(horizonGrid);

  const particleTex = createSoftParticleTexture();
  let dust = createDustGeometry(profile.starCount);
  const bokehMat = new THREE.PointsMaterial({
    size: 0.22,
    map: particleTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const bokehPoints = new THREE.Points(dust.geo, bokehMat);
  scene.add(bokehPoints);

  let currentStarCount = profile.starCount;

  return {
    get envMap() {
      return envMap;
    },
    horizonGrid,
    bokehPoints,
    update(time, dt, selfBoardPos, enemyBoardPos, reducedMotion) {
      gridMat.uniforms.uTime!.value = reducedMotion ? 0 : time;
      (gridMat.uniforms.uSelfCenter!.value as THREE.Vector2).set(selfBoardPos.x, selfBoardPos.z);
      (gridMat.uniforms.uEnemyCenter!.value as THREE.Vector2).set(enemyBoardPos.x, enemyBoardPos.z);
      if (!reducedMotion) {
        const posAttr = dust.geo.attributes.position as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const speeds = dust.speeds;
        for (let i = 0; i < currentStarCount; i += 1) {
          const i3 = i * 3;
          arr[i3 + 1] = arr[i3 + 1]! + dt * speeds[i]!;
          arr[i3] = arr[i3]! + Math.sin(time * 0.35 + i) * dt * 0.05;
          if (arr[i3 + 1]! > 11.7) arr[i3 + 1] = -2.8;
        }
        posAttr.needsUpdate = true;
      }
    },
    applyQuality(_renderer, nextProfile) {
      if (nextProfile.starCount !== currentStarCount) {
        currentStarCount = nextProfile.starCount;
        const nextDust = createDustGeometry(nextProfile.starCount);
        bokehPoints.geometry = nextDust.geo;
        dust.geo.dispose();
        dust = nextDust;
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
      dust.geo.dispose();
      bokehMat.dispose();
      particleTex.dispose();
      scene.remove(horizonGrid, bokehPoints);
    },
  };
}
