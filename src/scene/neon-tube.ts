import * as THREE from 'three';

const SHARED_VIEWPORT_H = { value: 720 };

/**
 * Updates the shared drawing-buffer pixel height used by all pixel-clamped neon tubes.
 * Call whenever canvas size or pixel ratio changes.
 */
export function setNeonTubeViewportHeight(drawingBufferHeightPx: number): void {
  if (Number.isFinite(drawingBufferHeightPx) && drawingBufferHeightPx >= 1) {
    SHARED_VIEWPORT_H.value = drawingBufferHeightPx;
  }
}

/**
 * Smooth cylindrical HDR neon tube material with screen-space minimum-pixel thickness clamping
 * and energy conservation. Prevents subpixel breakup/dashing when zoomed out while keeping
 * analytical ~1px silhouette anti-aliasing without narrowing the glowing core.
 */
export function createNeonTubeMaterial(
  color: THREE.Color,
  intensity: number,
  radius = 0.036,
  minPx = 1.65,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: color.clone() },
      uIntensity: { value: intensity },
      uRadius: { value: radius },
      uMinPx: { value: minPx },
      uViewportH: SHARED_VIEWPORT_H,
    },
    vertexShader: /* glsl */ `
      uniform float uRadius;
      uniform float uMinPx;
      uniform float uViewportH;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying float vEnergy;

      void main() {
        float modelScale = max(length(modelViewMatrix[0].xyz), 0.001);
        vec4 mvCenter = modelViewMatrix * vec4(position - normal * uRadius, 1.0);
        float depth = max(-mvCenter.z, 0.1);
        float projScale = max(abs(projectionMatrix[1][1]), 0.001);
        float pxWorld = (2.0 * depth) / (projScale * max(uViewportH, 1.0));

        float worldRadius = uRadius * modelScale;
        float rEff = max(worldRadius, uMinPx * 0.5 * pxWorld);
        vEnergy = clamp(worldRadius / max(rEff, 0.0001), 0.18, 1.0);

        float expandLocal = max(0.0, rEff - worldRadius) / modelScale;
        vec4 mv = modelViewMatrix * vec4(position + normal * expandLocal, 1.0);
        vViewPos = -mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying float vEnergy;

      void main() {
        float ndotv = abs(dot(normalize(vNormalView), normalize(vViewPos)));
        float core = pow(clamp(ndotv, 0.0001, 1.0), 0.72);
        // Analytical ~1px silhouette AA without sacrificing half the tube diameter
        float edgeWidth = clamp(fwidth(ndotv) * 1.15, 0.06, 0.28);
        float alpha = smoothstep(0.0, edgeWidth, ndotv) * vEnergy;
        vec3 col = mix(uColor, vec3(1.0), core * 0.16) * uIntensity * (0.52 + 0.68 * core);
        gl_FragColor = vec4(max(col, vec3(0.0)), clamp(alpha, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
}

/**
 * Builds a seamless rectangular perimeter of cylindrical neon tubes with spherical corner caps
 * and optional vertical suspension struts underneath.
 */
export function buildNeonRectFrame(
  parent: THREE.Object3D,
  options: {
    width: number;
    depth: number;
    y: number;
    radius: number;
    material: THREE.Material;
    strutMaterial?: THREE.Material;
    strutHeight?: number;
    strutY?: number;
    strutRadius?: number;
    trackGeo: <T extends THREE.BufferGeometry>(g: T) => T;
  },
): void {
  const { width, depth, y, radius, material, trackGeo } = options;
  const halfW = width / 2;
  const halfD = depth / 2;

  const tubeXGeo = trackGeo(new THREE.CylinderGeometry(radius, radius, width, 12, 1, true));
  tubeXGeo.rotateZ(Math.PI / 2);
  const tubeZGeo = trackGeo(new THREE.CylinderGeometry(radius, radius, depth, 12, 1, true));
  tubeZGeo.rotateX(Math.PI / 2);
  const cornerGeo = trackGeo(new THREE.SphereGeometry(radius * 1.04, 12, 8));

  for (const s of [-1, 1]) {
    const hTube = new THREE.Mesh(tubeXGeo, material);
    hTube.position.set(0, y, s * halfD);
    const vTube = new THREE.Mesh(tubeZGeo, material);
    vTube.position.set(s * halfW, y, 0);
    parent.add(hTube, vTube);
  }

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cap = new THREE.Mesh(cornerGeo, material);
      cap.position.set(sx * halfW, y, sz * halfD);
      parent.add(cap);
    }
  }

  if (options.strutHeight && options.strutY !== undefined) {
    const strutR = options.strutRadius ?? radius * 0.72;
    const strutMat = options.strutMaterial ?? material;
    const strutGeo = trackGeo(new THREE.CylinderGeometry(strutR, strutR, options.strutHeight, 10, 1, true));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const strut = new THREE.Mesh(strutGeo, strutMat);
        strut.position.set(sx * halfW, options.strutY, sz * halfD);
        parent.add(strut);
      }
    }
  }
}
