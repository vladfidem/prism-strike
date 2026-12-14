import * as THREE from 'three';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import type { ResolvedQualityProfile } from './quality';

const BLOOM_LEVELS = 5;

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * Pass 0: Inline NaN/Inf sanitization + soft-knee HDR threshold + 13-tap Jimenez downsample
 * with Karis luma weighting to suppress thin-line fireflies and temporal bloom flicker.
 */
const BLOOM_PREFILTER_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform vec2 uTexelSize;
  uniform float uThreshold;
  uniform float uKnee;
  varying vec2 vUv;

  vec3 sanitize(vec3 c) {
    if (!(c.r >= 0.0)) c.r = 0.0;
    if (!(c.g >= 0.0)) c.g = 0.0;
    if (!(c.b >= 0.0)) c.b = 0.0;
    return min(c, vec3(32.0));
  }

  vec3 applyThreshold(vec3 c) {
    float br = max(c.r, max(c.g, c.b));
    float knee = max(uThreshold * uKnee, 0.0001);
    float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
    soft = (soft * soft) / (4.0 * knee);
    float contrib = max(soft, br - uThreshold) / max(br, 0.0001);
    return c * max(contrib, 0.0);
  }

  vec3 tap(vec2 offset) {
    return applyThreshold(sanitize(texture2D(tInput, clamp(vUv + offset, vec2(0.0), vec2(1.0))).rgb));
  }

  float karisLuma(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
  }

  void main() {
    vec2 h = uTexelSize;
    vec2 h2 = uTexelSize * 2.0;

    vec3 a = tap(vec2(-h2.x,  h2.y));
    vec3 b = tap(vec2(  0.0,  h2.y));
    vec3 c = tap(vec2( h2.x,  h2.y));

    vec3 d = tap(vec2(-h.x,   h.y));
    vec3 e = tap(vec2( h.x,   h.y));

    vec3 f = tap(vec2(-h2.x,  0.0));
    vec3 g = tap(vec2(  0.0,  0.0));
    vec3 hi = tap(vec2( h2.x,  0.0));

    vec3 i = tap(vec2(-h.x,  -h.y));
    vec3 j = tap(vec2( h.x,  -h.y));

    vec3 k = tap(vec2(-h2.x, -h2.y));
    vec3 l = tap(vec2(  0.0, -h2.y));
    vec3 m = tap(vec2( h2.x, -h2.y));

    vec3 g0 = (d + e + i + j) * 0.25;
    vec3 g1 = (a + b + f + g) * 0.25;
    vec3 g2 = (b + c + g + hi) * 0.25;
    vec3 g3 = (f + g + k + l) * 0.25;
    vec3 g4 = (g + hi + l + m) * 0.25;

    float w0 = 0.5   / (1.0 + karisLuma(g0));
    float w1 = 0.125 / (1.0 + karisLuma(g1));
    float w2 = 0.125 / (1.0 + karisLuma(g2));
    float w3 = 0.125 / (1.0 + karisLuma(g3));
    float w4 = 0.125 / (1.0 + karisLuma(g4));

    vec3 col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / max(w0 + w1 + w2 + w3 + w4, 0.0001);
    gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
  }
`;

/**
 * Subsequent 2:1 13-tap Jimenez downsample passes along the bloom pyramid.
 */
const BLOOM_DOWNSAMPLE_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform vec2 uTexelSize;
  varying vec2 vUv;

  vec3 tap(vec2 offset) {
    return texture2D(tInput, clamp(vUv + offset, vec2(0.0), vec2(1.0))).rgb;
  }

  void main() {
    vec2 h = uTexelSize;
    vec2 h2 = uTexelSize * 2.0;

    vec3 a = tap(vec2(-h2.x,  h2.y));
    vec3 b = tap(vec2(  0.0,  h2.y));
    vec3 c = tap(vec2( h2.x,  h2.y));

    vec3 d = tap(vec2(-h.x,   h.y));
    vec3 e = tap(vec2( h.x,   h.y));

    vec3 f = tap(vec2(-h2.x,  0.0));
    vec3 g = tap(vec2(  0.0,  0.0));
    vec3 hi = tap(vec2( h2.x,  0.0));

    vec3 i = tap(vec2(-h.x,  -h.y));
    vec3 j = tap(vec2( h.x,  -h.y));

    vec3 k = tap(vec2(-h2.x, -h2.y));
    vec3 l = tap(vec2(  0.0, -h2.y));
    vec3 m = tap(vec2( h2.x, -h2.y));

    vec3 g0 = (d + e + i + j) * 0.25;
    vec3 g1 = (a + b + f + g) * 0.25;
    vec3 g2 = (b + c + g + hi) * 0.25;
    vec3 g3 = (f + g + k + l) * 0.25;
    vec3 g4 = (g + hi + l + m) * 0.25;

    vec3 col = g0 * 0.5 + (g1 + g2 + g3 + g4) * 0.125;
    gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
  }
`;

/**
 * 9-tap tent upsample accumulated additively into the next finer bloom mip.
 */
const BLOOM_UPSAMPLE_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform vec2 uTexelSize;
  uniform float uWeight;
  varying vec2 vUv;

  void main() {
    vec2 d = uTexelSize;
    vec3 col = texture2D(tInput, clamp(vUv + vec2(-d.x,  d.y), vec2(0.0), vec2(1.0))).rgb;
    col += texture2D(tInput, clamp(vUv + vec2( 0.0,  d.y), vec2(0.0), vec2(1.0))).rgb * 2.0;
    col += texture2D(tInput, clamp(vUv + vec2( d.x,  d.y), vec2(0.0), vec2(1.0))).rgb;

    col += texture2D(tInput, clamp(vUv + vec2(-d.x,  0.0), vec2(0.0), vec2(1.0))).rgb * 2.0;
    col += texture2D(tInput, vUv).rgb * 4.0;
    col += texture2D(tInput, clamp(vUv + vec2( d.x,  0.0), vec2(0.0), vec2(1.0))).rgb * 2.0;

    col += texture2D(tInput, clamp(vUv + vec2(-d.x, -d.y), vec2(0.0), vec2(1.0))).rgb;
    col += texture2D(tInput, clamp(vUv + vec2( 0.0, -d.y), vec2(0.0), vec2(1.0))).rgb * 2.0;
    col += texture2D(tInput, clamp(vUv + vec2( d.x, -d.y), vec2(0.0), vec2(1.0))).rgb;

    gl_FragColor = vec4(max(col * (uWeight / 16.0), vec3(0.0)), 1.0);
  }
`;

/**
 * Single full-resolution post-processing pass:
 * inline NaN/Inf sanitize + impact chromatic aberration + dual-filter bloom composite +
 * ACES Filmic tone mapping + sRGB encoding + optical vignette + impact flash + grain.
 */
const FINAL_COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform float uBloomStrength;
  uniform float uAmount;
  uniform float uVignette;
  uniform float uTime;
  uniform float uFlash;
  varying vec2 vUv;

  #include <tonemapping_pars_fragment>

  vec3 sanitize(vec3 c) {
    if (!(c.r >= 0.0)) c.r = 0.0;
    if (!(c.g >= 0.0)) c.g = 0.0;
    if (!(c.b >= 0.0)) c.b = 0.0;
    return min(c, vec3(32.0));
  }

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }

  void main() {
    vec2 centered = vUv - 0.5;
    float r = length(centered);

    vec3 hdr;
    if (uAmount > 0.001) {
      vec2 dir = centered / max(r, 0.0001);
      float ca = uAmount * (0.0008 + r * r * 0.022);
      float red = texture2D(tScene, clamp(vUv + dir * ca, vec2(0.0), vec2(1.0))).r;
      float green = texture2D(tScene, vUv).g;
      float blue = texture2D(tScene, clamp(vUv - dir * ca, vec2(0.0), vec2(1.0))).b;
      hdr = sanitize(vec3(red, green, blue));
    } else {
      hdr = sanitize(texture2D(tScene, vUv).rgb);
    }

    if (uBloomStrength > 0.001) {
      vec3 bloom = max(texture2D(tBloom, vUv).rgb, vec3(0.0));
      hdr += bloom * uBloomStrength;
    }

    vec3 color = ACESFilmicToneMapping(hdr);
    color = sRGBTransferOETF(vec4(color, 1.0)).rgb;

    // Deep edge vignette to frame the floating matrices
    float vig = smoothstep(0.98, 0.28, r * uVignette);
    color *= mix(0.32, 1.0, vig);

    // Impact screen flash (brightest at edges for kinetic punch)
    color += uFlash * vec3(1.0, 0.88, 1.0) * (0.35 + 0.65 * (1.0 - vig));

    // Whisper-subtle dithering grain (static on mobile to save high-DPR shimmer/energy)
    float grain = (hash(vUv * 821.0 + fract(uTime) * 59.0) - 0.5) * 0.009;
    color += grain;

    gl_FragColor = vec4(max(color, 0.0), 1.0);
  }
`;

export interface PostFxRig {
  render: () => void;
  spikeAberration: (amount: number) => void;
  flashScreen: (amount: number) => void;
  update: (time: number, dt: number) => void;
  resize: (width: number, height: number, pixelRatio: number) => void;
  dispose: () => void;
}

function supportsHalfFloatRenderTarget(renderer: THREE.WebGLRenderer): boolean {
  const gl = renderer.getContext();
  if (renderer.capabilities.isWebGL2) {
    return Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  }
  return Boolean(gl.getExtension('EXT_color_buffer_half_float') && gl.getExtension('OES_texture_half_float'));
}

export const BLOOM_HALF_PREFILTER_RATIO = 2.35;

export interface BloomChainPlan {
  baseW: number;
  baseH: number;
  useHalfPrefilter: boolean;
  halfW: number;
  halfH: number;
  prefilterMaxRatio: number;
  mip0MaxRatio: number;
}

function computeBloomBaseSize(cssW: number, cssH: number): { w: number; h: number } {
  const minDim = Math.min(cssW, cssH);
  const scale = minDim < 600 ? 0.65 : 0.5;
  const rawW = cssW * scale;
  const rawH = cssH * scale;
  const cap = Math.min(1, 960 / Math.max(1, Math.max(rawW, rawH)));
  return {
    w: Math.max(4, Math.round(rawW * cap)),
    h: Math.max(4, Math.round(rawH * cap)),
  };
}

/**
 * Computes the fixed CSS-resolution bloom pyramid base size and decides whether
 * an intermediate 2:1 Karis prefilter pass is needed so no single downsample
 * exceeds ~2.35:1 (preventing thin-neon sampling gaps and temporal bloom shimmer).
 */
export function computeBloomChainPlan(
  bufW: number,
  bufH: number,
  cssW: number,
  cssH: number,
): BloomChainPlan {
  const safeBufW = Math.max(1, Math.floor(bufW));
  const safeBufH = Math.max(1, Math.floor(bufH));
  const base = computeBloomBaseSize(Math.max(1, Math.floor(cssW)), Math.max(1, Math.floor(cssH)));
  const directRatio = Math.max(safeBufW / base.w, safeBufH / base.h);
  const useHalfPrefilter = directRatio > BLOOM_HALF_PREFILTER_RATIO;
  const halfW = Math.max(4, Math.ceil(safeBufW / 2));
  const halfH = Math.max(4, Math.ceil(safeBufH / 2));
  return {
    baseW: base.w,
    baseH: base.h,
    useHalfPrefilter,
    halfW,
    halfH,
    prefilterMaxRatio: useHalfPrefilter
      ? Math.max(safeBufW / halfW, safeBufH / halfH)
      : directRatio,
    mip0MaxRatio: useHalfPrefilter
      ? Math.max(halfW / base.w, halfH / base.h)
      : directRatio,
  };
}

export function createPostFxRig(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  pixelRatio: number,
  profile: ResolvedQualityProfile,
): PostFxRig {
  let cssW = Math.max(1, Math.floor(width));
  let cssH = Math.max(1, Math.floor(height));
  let bufW = Math.max(1, Math.floor(cssW * pixelRatio));
  let bufH = Math.max(1, Math.floor(cssH * pixelRatio));

  const useHalfFloat = supportsHalfFloatRenderTarget(renderer);
  const rtType = useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const maxHwSamples = renderer.capabilities.isWebGL2 ? renderer.capabilities.maxSamples || 0 : 0;
  const sceneSamples = Math.min(profile.msaaSamples, maxHwSamples);
  const staticGrain = profile.staticGrain;

  // Dedicated MSAA HDR scene buffer resolved directly by hardware into sceneTarget.texture (no depth resolve!)
  const sceneTarget = new THREE.WebGLRenderTarget(bufW, bufH, {
    type: rtType,
    samples: sceneSamples,
    depthBuffer: true,
    stencilBuffer: false,
    resolveDepthBuffer: false,
    resolveStencilBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });

  // Fixed CSS-pixel dual-filter bloom mip chain (5 levels, completely decoupled from DPR!)
  const bloomMips: THREE.WebGLRenderTarget[] = [];
  let bloomPlan = computeBloomChainPlan(bufW, bufH, cssW, cssH);
  let mw = bloomPlan.baseW;
  let mh = bloomPlan.baseH;
  for (let i = 0; i < BLOOM_LEVELS; i += 1) {
    bloomMips.push(
      new THREE.WebGLRenderTarget(mw, mh, {
        type: rtType,
        samples: 0,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      }),
    );
    mw = Math.max(2, Math.floor(mw / 2));
    mh = Math.max(2, Math.floor(mh / 2));
  }

  // Optional 2:1 intermediate prefilter target when sceneTarget -> mip0 exceeds 2.35:1
  let halfTarget: THREE.WebGLRenderTarget | null = null;
  const ensureHalfTarget = (): THREE.WebGLRenderTarget => {
    if (!halfTarget) {
      halfTarget = new THREE.WebGLRenderTarget(bloomPlan.halfW, bloomPlan.halfH, {
        type: rtType,
        samples: 0,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    } else if (halfTarget.width !== bloomPlan.halfW || halfTarget.height !== bloomPlan.halfH) {
      halfTarget.setSize(bloomPlan.halfW, bloomPlan.halfH);
    }
    return halfTarget;
  };
  if (profile.bloomEnabled && bloomPlan.useHalfPrefilter) {
    ensureHalfTarget();
  }

  // Fallback LDR target + FXAA pass strictly when hardware WebGL2 MSAA is unavailable
  let fxaaTarget: THREE.WebGLRenderTarget | null = null;
  let fxaaMat: THREE.ShaderMaterial | null = null;
  if (sceneSamples === 0) {
    fxaaTarget = new THREE.WebGLRenderTarget(bufW, bufH, {
      type: THREE.UnsignedByteType,
      samples: 0,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    const fxaaUniforms = THREE.UniformsUtils.clone(FXAAShader.uniforms);
    (fxaaUniforms.resolution!.value as THREE.Vector2).set(1 / bufW, 1 / bufH);
    fxaaMat = new THREE.ShaderMaterial({
      uniforms: fxaaUniforms,
      vertexShader: FXAAShader.vertexShader,
      fragmentShader: FXAAShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false,
    });
  }

  const prefilterMat = new THREE.ShaderMaterial({
    uniforms: {
      tInput: { value: sceneTarget.texture },
      uTexelSize: { value: new THREE.Vector2(1 / bufW, 1 / bufH) },
      uThreshold: { value: useHalfFloat ? 0.8 : 0.7 },
      uKnee: { value: 0.35 },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BLOOM_PREFILTER_FRAG,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });

  const downsampleMat = new THREE.ShaderMaterial({
    uniforms: {
      tInput: { value: null as THREE.Texture | null },
      uTexelSize: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BLOOM_DOWNSAMPLE_FRAG,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });

  const upsampleMat = new THREE.ShaderMaterial({
    uniforms: {
      tInput: { value: null as THREE.Texture | null },
      uTexelSize: { value: new THREE.Vector2(1, 1) },
      uWeight: { value: 0.58 },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BLOOM_UPSAMPLE_FRAG,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });

  const bloomEnabled = profile.bloomEnabled;
  const finalMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: sceneTarget.texture },
      tBloom: { value: bloomMips[0]!.texture },
      uBloomStrength: { value: bloomEnabled ? profile.bloomStrength * 0.72 : 0 },
      toneMappingExposure: { value: renderer.toneMappingExposure },
      uAmount: { value: 0 },
      uVignette: { value: 0.92 },
      uTime: { value: 0 },
      uFlash: { value: 0 },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: FINAL_COMPOSITE_FRAG,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });

  // Rig-owned single fullscreen triangle (avoids disposing Three's shared FullScreenQuad geometry)
  const fsGeo = new THREE.BufferGeometry();
  fsGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  fsGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
  const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const fsMesh = new THREE.Mesh(fsGeo, finalMat);
  fsMesh.frustumCulled = false;

  let chroma = 0;
  let whiteFlash = 0;
  let fallbackDirectRender = false;

  return {
    render() {
      if (fallbackDirectRender) {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        return;
      }
      const prevAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      try {
        // 1. Scene render into hardware-MSAA HDR target
        renderer.setRenderTarget(sceneTarget);
        renderer.clear(true, true, false);
        renderer.render(scene, camera);

        // 2. Dual-filter bloom on fixed CSS-resolution pyramid (with 2:1 anti-aliasing prefilter when DPR ratio > 2.35)
        if (bloomEnabled) {
          const mip0 = bloomMips[0]!;
          prefilterMat.uniforms.tInput!.value = sceneTarget.texture;
          (prefilterMat.uniforms.uTexelSize!.value as THREE.Vector2).set(1 / bufW, 1 / bufH);
          fsMesh.material = prefilterMat;

          if (bloomPlan.useHalfPrefilter) {
            const half = ensureHalfTarget();
            renderer.setRenderTarget(half);
            renderer.clear(true, false, false);
            renderer.render(fsMesh, fsCam);

            downsampleMat.uniforms.tInput!.value = half.texture;
            (downsampleMat.uniforms.uTexelSize!.value as THREE.Vector2).set(1 / half.width, 1 / half.height);
            fsMesh.material = downsampleMat;
            renderer.setRenderTarget(mip0);
            renderer.clear(true, false, false);
            renderer.render(fsMesh, fsCam);
          } else {
            renderer.setRenderTarget(mip0);
            renderer.clear(true, false, false);
            renderer.render(fsMesh, fsCam);
          }

          fsMesh.material = downsampleMat;
          for (let i = 1; i < BLOOM_LEVELS; i += 1) {
            const src = bloomMips[i - 1]!;
            const dst = bloomMips[i]!;
            downsampleMat.uniforms.tInput!.value = src.texture;
            (downsampleMat.uniforms.uTexelSize!.value as THREE.Vector2).set(1 / src.width, 1 / src.height);
            renderer.setRenderTarget(dst);
            renderer.clear(true, false, false);
            renderer.render(fsMesh, fsCam);
          }

          fsMesh.material = upsampleMat;
          for (let i = BLOOM_LEVELS - 1; i >= 1; i -= 1) {
            const src = bloomMips[i]!;
            const dst = bloomMips[i - 1]!;
            upsampleMat.uniforms.tInput!.value = src.texture;
            (upsampleMat.uniforms.uTexelSize!.value as THREE.Vector2).set(1 / src.width, 1 / src.height);
            renderer.setRenderTarget(dst);
            renderer.render(fsMesh, fsCam);
          }
        }

        // 3. Single full-res final pass: sanitize + bloom + ACES + sRGB + chroma + vignette + flash + grain
        finalMat.uniforms.tScene!.value = sceneTarget.texture;
        finalMat.uniforms.tBloom!.value = bloomMips[0]!.texture;
        finalMat.uniforms.toneMappingExposure!.value = renderer.toneMappingExposure;
        fsMesh.material = finalMat;

        if (fxaaTarget && fxaaMat) {
          renderer.setRenderTarget(fxaaTarget);
          renderer.clear(true, false, false);
          renderer.render(fsMesh, fsCam);

          fxaaMat.uniforms.tDiffuse!.value = fxaaTarget.texture;
          fsMesh.material = fxaaMat;
          renderer.setRenderTarget(null);
          renderer.clear(true, false, false);
          renderer.render(fsMesh, fsCam);
        } else {
          renderer.setRenderTarget(null);
          renderer.clear(true, false, false);
          renderer.render(fsMesh, fsCam);
        }
      } catch {
        // Graceful Safari / low-memory fallback so the board never disappears
        fallbackDirectRender = true;
        renderer.setRenderTarget(null);
        renderer.autoClear = true;
        renderer.render(scene, camera);
      } finally {
        renderer.autoClear = prevAutoClear;
      }
    },
    spikeAberration(amount) {
      chroma = Math.min(1.2, Math.max(chroma, amount));
    },
    flashScreen(amount) {
      whiteFlash = Math.min(0.65, Math.max(whiteFlash, amount));
    },
    update(time, dt) {
      chroma *= Math.exp(-dt * 7.2);
      whiteFlash *= Math.exp(-dt * 9.0);
      finalMat.uniforms.uAmount!.value = chroma > 0.005 ? chroma * 5.0 : 0;
      finalMat.uniforms.uVignette!.value = 0.92 + chroma * 0.45;
      finalMat.uniforms.uFlash!.value = whiteFlash;
      finalMat.uniforms.uTime!.value = staticGrain ? 0 : time;
    },
    resize(w, h, pr) {
      const nextCssW = Math.max(1, Math.floor(w));
      const nextCssH = Math.max(1, Math.floor(h));
      const nextBufW = Math.max(1, Math.floor(nextCssW * pr));
      const nextBufH = Math.max(1, Math.floor(nextCssH * pr));

      if (nextBufW !== bufW || nextBufH !== bufH) {
        bufW = nextBufW;
        bufH = nextBufH;
        sceneTarget.setSize(bufW, bufH);
        if (fxaaTarget && fxaaMat) {
          fxaaTarget.setSize(bufW, bufH);
          (fxaaMat.uniforms.resolution!.value as THREE.Vector2).set(1 / bufW, 1 / bufH);
        }
      }

      // Bloom pyramid depends strictly on CSS dimensions — DPR governor changes never reallocate it
      if (nextCssW !== cssW || nextCssH !== cssH) {
        cssW = nextCssW;
        cssH = nextCssH;
        const base = computeBloomBaseSize(cssW, cssH);
        let bw = base.w;
        let bh = base.h;
        for (let i = 0; i < BLOOM_LEVELS; i += 1) {
          bloomMips[i]!.setSize(bw, bh);
          bw = Math.max(2, Math.floor(bw / 2));
          bh = Math.max(2, Math.floor(bh / 2));
        }
      }

      bloomPlan = computeBloomChainPlan(bufW, bufH, cssW, cssH);
      if (bloomEnabled && bloomPlan.useHalfPrefilter && halfTarget) {
        if (halfTarget.width !== bloomPlan.halfW || halfTarget.height !== bloomPlan.halfH) {
          halfTarget.setSize(bloomPlan.halfW, bloomPlan.halfH);
        }
      }
    },
    dispose() {
      sceneTarget.dispose();
      halfTarget?.dispose();
      halfTarget = null;
      for (const mip of bloomMips) mip.dispose();
      bloomMips.length = 0;
      fxaaTarget?.dispose();
      fxaaMat?.dispose();
      prefilterMat.dispose();
      downsampleMat.dispose();
      upsampleMat.dispose();
      finalMat.dispose();
      fsGeo.dispose();
    },
  };
}
