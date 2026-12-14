import * as THREE from 'three';

export interface NeonRimMaterialOptions {
  /** Centerline half-extent of the rounded square frame in world units. */
  halfSize?: number;
  /** Centerline corner radius in world units. */
  cornerRadius?: number;
  /** Half-thickness of the core neon stroke in world units. */
  halfWidth?: number;
  /** Half-size of the hosting PlaneGeometry quad in world units (for smooth zero-edge fade). */
  quadHalfSize?: number;
  /** Analytical self-halo strength (temporally stable, independent of post bloom). */
  haloStrength?: number;
  /** Analytical self-halo exponential falloff rate (1 / world units). */
  haloFalloff?: number;
}

/**
 * Analytical SDF rounded-rectangle neon rim shader for InstancedMesh tile grids.
 * Uses screen-space derivatives of the signed distance (not abs(sd), avoiding centerline
 * derivative cancellation) so horizontal foreshortened edges on distant boards maintain a
 * guaranteed minimum ~1.4px thickness with energy conservation — zero breakup or shimmer.
 */
export function createNeonRimMaterial(options: NeonRimMaterialOptions = {}): THREE.ShaderMaterial {
  const halfSize = options.halfSize ?? 0.367;
  const cornerRadius = options.cornerRadius ?? 0.072;
  const halfWidth = options.halfWidth ?? 0.035;
  const quadHalfSize = options.quadHalfSize ?? 0.48;
  const haloStrength = options.haloStrength ?? 0.16;
  const haloFalloff = options.haloFalloff ?? 44.0;

  return new THREE.ShaderMaterial({
    uniforms: {
      uHalf: { value: halfSize },
      uRadius: { value: cornerRadius },
      uHalfWidth: { value: halfWidth },
      uQuadHalf: { value: quadHalfSize },
      uHalo: { value: haloStrength },
      uHaloFalloff: { value: haloFalloff },
    },
    vertexShader: /* glsl */ `
      varying vec2 vLocal;
      varying vec3 vColor;

      void main() {
        vLocal = position.xz;
        #ifdef USE_INSTANCING_COLOR
          vColor = instanceColor;
        #else
          vColor = vec3(1.0);
        #endif

        vec4 mvPosition = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uHalf;
      uniform float uRadius;
      uniform float uHalfWidth;
      uniform float uQuadHalf;
      uniform float uHalo;
      uniform float uHaloFalloff;

      varying vec2 vLocal;
      varying vec3 vColor;

      float sdRoundBox(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + r;
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
      }

      void main() {
        float sd = sdRoundBox(vLocal, vec2(uHalf), uRadius);
        float d = abs(sd);

        // Isotropic pixel footprint along the smooth signed distance gradient (|grad sd| = 1)
        float aa = max(length(vec2(dFdx(sd), dFdy(sd))), 0.0005);

        // Guarantee >= ~1.4 device pixels core thickness at all angles & zoom levels
        float hw = max(uHalfWidth, aa * 0.7);
        float energy = uHalfWidth / hw;

        float core = 1.0 - smoothstep(max(0.0, hw - aa * 0.72), hw + aa * 0.72, d);

        // Soft analytical halo band-limited to >= ~1.1px with energy conservation (no distant sparkle)
        float safeFalloff = max(uHaloFalloff, 0.0001);
        float effFalloff = min(safeFalloff, 1.0 / (aa * 1.1));
        float haloEnergy = effFalloff / safeFalloff;
        float outerDist = max(d - hw, 0.0);
        float quadEdge = uQuadHalf - max(abs(vLocal.x), abs(vLocal.y));
        float edgeFade = smoothstep(0.0, max(0.032, aa * 1.2), quadEdge);
        float halo = exp(-outerDist * effFalloff) * uHalo * haloEnergy * mix(1.0, energy, 0.5) * edgeFade;

        float intensity = core * energy + halo;
        if (intensity <= 0.001) discard;

        vec3 col = max(vColor * intensity, vec3(0.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}
