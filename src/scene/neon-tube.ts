import * as THREE from 'three';

/**
 * Smooth cylindrical HDR neon tube material: hot luminous core with an analytical
 * view-angle alpha falloff to 0 at polygon silhouettes (zero stair-stepping even at
 * shallow perspective angles) and fog disabled so brightness never fades with camera distance.
 */
export function createNeonTubeMaterial(color: THREE.Color, intensity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: color.clone() },
      uIntensity: { value: intensity },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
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
      void main() {
        float ndotv = abs(dot(normalize(vNormalView), normalize(vViewPos)));
        float core = pow(clamp(ndotv, 0.0001, 1.0), 0.72);
        float alpha = smoothstep(0.02, 0.44, ndotv);
        vec3 col = mix(uColor, vec3(1.0), core * 0.16) * uIntensity * (0.48 + 0.72 * core);
        gl_FragColor = vec4(col, alpha);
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
    const strutGeo = trackGeo(new THREE.CylinderGeometry(strutR, strutR, options.strutHeight, 10, 1, true));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const strut = new THREE.Mesh(strutGeo, material);
        strut.position.set(sx * halfW, options.strutY, sz * halfD);
        parent.add(strut);
      }
    }
  }
}
