import * as THREE from 'three';
import type { ResolvedQualityProfile } from './quality';
import { createSoftParticleTexture } from './textures';

export interface ArenaEnvironment {
  releaseEnvMap: () => void;
  horizonGrid: THREE.Mesh;
  bokehPoints: THREE.Points;
  update: (
    time: number,
    dt: number,
    selfBoardPos: THREE.Vector3,
    enemyBoardPos: THREE.Vector3,
    reducedMotion: boolean,
    selfShown?: number,
    enemyShown?: number,
    trayPos?: THREE.Vector3,
    trayShown?: number,
  ) => void;
  applyQuality: (renderer: THREE.WebGLRenderer, profile: ResolvedQualityProfile) => void;
  setThemeColors: (primaryHex: number, secondaryHex: number, bgHex: number) => void;
  rebuildEnvMap: (renderer: THREE.WebGLRenderer) => void;
  dispose: () => void;
}

function buildNeonStudioEnvMap(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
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

  return rt;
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
  uniform vec3 uSelfBoard;
  uniform vec3 uEnemyBoard;
  uniform vec3 uTrayBoard;
  uniform vec3 uPrimaryTint;
  uniform vec3 uSecondaryTint;
  varying vec3 vWorldPos;

  float sdRoundedBox(vec2 p, vec2 halfSize, float radius) {
    vec2 q = abs(p) - halfSize + vec2(radius);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  }

  float boardMask(vec2 delta, float shown, vec2 halfSize, float radius, vec2 fade) {
    if (shown <= 0.0) return 1.0;
    return mix(1.0, smoothstep(fade.x, fade.y, sdRoundedBox(delta, halfSize, radius)), shown);
  }

  float boardGlow(vec2 delta, float shown, float falloff) {
    if (shown <= 0.0) return 0.0;
    return exp(-length(delta) * falloff) * shown;
  }

  float gridLine(vec2 grid, vec2 fw, float coreWidth, float glowWidth) {
    // Fade each axis smoothly before hitting Nyquist (fw >= 0.5) to eliminate horizon moire
    vec2 moireFade = 1.0 - smoothstep(vec2(0.28), vec2(0.72), fw);
    vec2 core = (1.0 - smoothstep(vec2(0.0), vec2(coreWidth), grid)) * moireFade;
    vec2 halo = (1.0 - smoothstep(vec2(0.0), vec2(glowWidth), grid)) * (0.22 * moireFade);
    return clamp(max(core.x + halo.x, core.y + halo.y), 0.0, 1.0);
  }

  float gridNodes(vec2 d, vec2 fw) {
    vec2 moireFade = 1.0 - smoothstep(vec2(0.24), vec2(0.65), fw);
    float node = 1.0 - smoothstep(0.0, 2.2, length(d));
    return node * moireFade.x * moireFade.y;
  }

  void main() {
    vec2 xz = vWorldPos.xz;
    float dist = length(xz);
    float radialFade = 1.0 - smoothstep(9.0, 56.0, dist);
    vec2 pixel = fwidth(xz);
    if (radialFade <= 0.002) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec2 selfDelta = xz - uSelfBoard.xy;
    vec2 enemyDelta = xz - uEnemyBoard.xy;
    vec2 trayDelta = xz - uTrayBoard.xy;

    // Both line scales share the same world-space derivatives. Nodes reuse the major grid.
    vec2 minorFw = max(pixel / 2.4, vec2(0.0005));
    vec2 majorFw = max(pixel / 7.2, vec2(0.0005));
    vec2 minorGrid = abs(fract(xz / 2.4 - 0.5) - 0.5) / minorFw;
    vec2 majorGrid = abs(fract(xz / 7.2 - 0.5) - 0.5) / majorFw;
    vec3 cyanTint = uPrimaryTint;
    vec3 magentaTint = uSecondaryTint;
    vec3 gridCol = vec3(0.0);
    // Beyond both smoothstep endpoints the lines and nodes contribute exactly zero.
    const float minorWidth = 2.4;
    const float majorWidth = 3.4;
    if (min(minorGrid.x, minorGrid.y) < minorWidth || min(majorGrid.x, majorGrid.y) < majorWidth) {
      float boardClear = boardMask(selfDelta, uSelfBoard.z, vec2(6.6), 0.9, vec2(0.8, 7.6))
                       * boardMask(enemyDelta, uEnemyBoard.z, vec2(6.6), 0.9, vec2(0.8, 7.6))
                       * boardMask(trayDelta, uTrayBoard.z, vec2(5.4, 4.2), 0.8, vec2(0.6, 6.2));
      float minor = gridLine(minorGrid, minorFw, 0.95, minorWidth) * 0.13;
      float major = gridLine(majorGrid, majorFw, 1.25, majorWidth) * 0.34;
      float nodes = gridNodes(majorGrid, majorFw) * 0.28;
      float lines = clamp(minor + major + nodes, 0.0, 0.85) * boardClear;
      vec3 baseGrad = mix(cyanTint, magentaTint, smoothstep(-18.0, 18.0, xz.x));
      float pulse = 0.78 + 0.22 * sin(dist * 0.26 - uTime * 1.1);
      gridCol = baseGrad * (0.34 * pulse) * lines;
    }

    float selfGlow = boardGlow(selfDelta, uSelfBoard.z, 0.15);
    float enemyGlow = boardGlow(enemyDelta, uEnemyBoard.z, 0.15);
    float trayGlow = boardGlow(trayDelta, uTrayBoard.z, 0.18);
    vec3 floorGlow = (cyanTint * (selfGlow + trayGlow * 0.55) + magentaTint * enemyGlow) * 0.042;
    vec3 finalCol = (gridCol + floorGlow) * radialFade;

    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

function createDustGeometry(
  count: number,
  primaryHex = 0x12f2ff,
  secondaryHex = 0xff2bd6,
): { geo: THREE.BufferGeometry; speeds: Float32Array; mixWeights: Float32Array } {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  const mixWeights = new Float32Array(count);
  const c1 = new THREE.Color(primaryHex);
  const c2 = new THREE.Color(secondaryHex);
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
    const w = rnd();
    mixWeights[i] = w;
    tmp.copy(c1).lerp(c2, w);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return { geo, speeds, mixWeights };
}

export function createArenaEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  profile: ResolvedQualityProfile,
): ArenaEnvironment {
  let envMap = buildNeonStudioEnvMap(renderer);
  scene.environment = envMap.texture;
  function releaseEnvMap(): void {
    scene.environment = null;
    envMap.dispose();
  }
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
      uSelfBoard: { value: new THREE.Vector3(-7.25, 0, 1) },
      uEnemyBoard: { value: new THREE.Vector3(7.25, 0, 1) },
      uTrayBoard: { value: new THREE.Vector3(6.85, 0, 0) },
      uPrimaryTint: { value: new THREE.Color(0x12f2ff) },
      uSecondaryTint: { value: new THREE.Color(0xff2bd6) },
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
  let themePrimaryHex = 0x12f2ff;
  let themeSecondaryHex = 0xff2bd6;
  const scratchC1 = new THREE.Color();
  const scratchC2 = new THREE.Color();
  const scratchTmp = new THREE.Color();

  return {
    releaseEnvMap,
    horizonGrid,
    bokehPoints,
    update(time, dt, selfBoardPos, enemyBoardPos, reducedMotion, selfShown = 1, enemyShown = 1, trayPos, trayShown = 0) {
      gridMat.uniforms.uTime!.value = reducedMotion ? 0 : time;
      (gridMat.uniforms.uSelfBoard!.value as THREE.Vector3).set(selfBoardPos.x, selfBoardPos.z, selfShown);
      (gridMat.uniforms.uEnemyBoard!.value as THREE.Vector3).set(enemyBoardPos.x, enemyBoardPos.z, enemyShown);
      if (trayPos) {
        (gridMat.uniforms.uTrayBoard!.value as THREE.Vector3).set(trayPos.x, trayPos.z, trayShown);
      } else {
        (gridMat.uniforms.uTrayBoard!.value as THREE.Vector3).z = 0;
      }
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
        const nextDust = createDustGeometry(nextProfile.starCount, themePrimaryHex, themeSecondaryHex);
        bokehPoints.geometry = nextDust.geo;
        dust.geo.dispose();
        dust = nextDust;
      }
    },
    setThemeColors(primaryHex, secondaryHex, bgHex) {
      themePrimaryHex = primaryHex;
      themeSecondaryHex = secondaryHex;
      (gridMat.uniforms.uPrimaryTint!.value as THREE.Color).setHex(primaryHex);
      (gridMat.uniforms.uSecondaryTint!.value as THREE.Color).setHex(secondaryHex);
      if (scene.background instanceof THREE.Color) {
        scene.background.setHex(bgHex);
      }
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setHex(bgHex);
      }
      scratchC1.setHex(primaryHex);
      scratchC2.setHex(secondaryHex);
      const colorAttr = dust.geo.attributes.color as THREE.BufferAttribute;
      const arr = colorAttr.array as Float32Array;
      const weights = dust.mixWeights;
      for (let i = 0; i < currentStarCount; i += 1) {
        scratchTmp.copy(scratchC1).lerp(scratchC2, weights[i]!);
        const i3 = i * 3;
        arr[i3] = scratchTmp.r;
        arr[i3 + 1] = scratchTmp.g;
        arr[i3 + 2] = scratchTmp.b;
      }
      colorAttr.needsUpdate = true;
    },
    rebuildEnvMap(r) {
      envMap = buildNeonStudioEnvMap(r);
      scene.environment = envMap.texture;
    },
    dispose() {
      releaseEnvMap();
      gridGeo.dispose();
      gridMat.dispose();
      dust.geo.dispose();
      bokehMat.dispose();
      particleTex.dispose();
      scene.remove(horizonGrid, bokehPoints);
    },
  };
}
