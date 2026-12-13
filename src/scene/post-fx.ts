import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import type { ResolvedQualityProfile } from './quality';

/**
 * Resolves MsaaScenePass into the non-MSAA HDR buffer while sanitizing any NaN/Inf values
 * before UnrealBloomPass so Apple/iOS Safari GPUs can never poison bloom mipmaps with black blocks.
 */
const SanitizeCopyShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 rgb = c.rgb;
      if (!(rgb.r >= 0.0)) rgb.r = 0.0;
      if (!(rgb.g >= 0.0)) rgb.g = 0.0;
      if (!(rgb.b >= 0.0)) rgb.b = 0.0;
      rgb = min(rgb, vec3(32.0));
      gl_FragColor = vec4(rgb, clamp(c.a, 0.0, 1.0));
    }
  `,
};

/**
 * Renders the 3D scene into a dedicated hardware-MSAA render target and resolves it ONCE
 * into EffectComposer's non-MSAA readBuffer before bloom/post passes run.
 * Gives true pre-bloom subpixel geometry anti-aliasing without MSAA ping-pong overhead on post passes.
 */
class MsaaScenePass extends Pass {
  private readonly msaaTarget: THREE.WebGLRenderTarget;
  private readonly copyMaterial: THREE.ShaderMaterial;
  private readonly copyQuad: FullScreenQuad;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    width: number,
    height: number,
    type: THREE.TextureDataType,
    samples: number,
  ) {
    super();
    this.needsSwap = false;
    this.msaaTarget = new THREE.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
      type,
      samples,
      depthBuffer: true,
      stencilBuffer: false,
    });
    const uniforms = THREE.UniformsUtils.clone(SanitizeCopyShader.uniforms);
    uniforms.tDiffuse!.value = this.msaaTarget.texture;
    this.copyMaterial = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: SanitizeCopyShader.vertexShader,
      fragmentShader: SanitizeCopyShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.copyQuad = new FullScreenQuad(this.copyMaterial);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    renderer.setRenderTarget(this.msaaTarget);
    renderer.clear(true, true, false);
    renderer.render(this.scene, this.camera);

    // Switching render target triggers a single hardware WebGL2 MSAA resolve into msaaTarget.texture
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clear(true, false, false);
    this.copyQuad.render(renderer);

    renderer.autoClear = prevAutoClear;
  }

  override setSize(width: number, height: number): void {
    this.msaaTarget.setSize(Math.max(1, width), Math.max(1, height));
  }

  override dispose(): void {
    this.msaaTarget.dispose();
    this.copyMaterial.dispose();
    this.copyQuad.dispose();
  }
}

/**
 * Display-space filmic post pass: zero chromatic split at rest for razor-smooth lines
 * (spikes kinetically on impacts), deep optical vignette, screen impact flash, and ultra-fine grain.
 */
const ChromaticVignetteShader = {
  uniforms: {
    tDiffuse: { value: null },
    uAmount: { value: 0.0 },
    uVignette: { value: 0.92 },
    uTime: { value: 0 },
    uFlash: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uAmount;
    uniform float uVignette;
    uniform float uTime;
    uniform float uFlash;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r = length(centered);

      vec3 color;
      if (uAmount > 0.001) {
        vec2 dir = centered / max(r, 0.0001);
        float ca = uAmount * (0.0008 + r * r * 0.022);
        color.r = texture2D(tDiffuse, clamp(vUv + dir * ca, 0.0, 1.0)).r;
        color.g = texture2D(tDiffuse, vUv).g;
        color.b = texture2D(tDiffuse, clamp(vUv - dir * ca, 0.0, 1.0)).b;
      } else {
        color = texture2D(tDiffuse, vUv).rgb;
      }

      // Deep edge vignette to frame the floating matrices
      float vig = smoothstep(0.98, 0.28, r * uVignette);
      color *= mix(0.32, 1.0, vig);

      // Impact screen flash (brightest at edges for kinetic punch)
      color += uFlash * vec3(1.0, 0.88, 1.0) * (0.35 + 0.65 * (1.0 - vig));

      // Whisper-subtle dithering grain (prevents dark banding without roughening thin lines)
      float grain = (hash(vUv * 821.0 + fract(uTime) * 59.0) - 0.5) * 0.009;
      color += grain;

      gl_FragColor = vec4(max(color, 0.0), 1.0);
    }
  `,
};

export interface PostFxRig {
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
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

export function createPostFxRig(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  pixelRatio: number,
  profile: ResolvedQualityProfile,
): PostFxRig {
  const safeW = Math.max(1, Math.floor(width));
  const safeH = Math.max(1, Math.floor(height));
  const bufW = Math.max(1, Math.floor(safeW * pixelRatio));
  const bufH = Math.max(1, Math.floor(safeH * pixelRatio));
  const useHalfFloat = supportsHalfFloatRenderTarget(renderer);
  const rtType = useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;

  // Non-MSAA ping-pong buffers for post-processing (zero MSAA resolve overhead on bloom/output/fx passes)
  const renderTarget = new THREE.WebGLRenderTarget(bufW, bufH, {
    type: rtType,
    samples: 0,
    depthBuffer: !renderer.capabilities.isWebGL2,
    stencilBuffer: false,
  });

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(safeW, safeH);

  const maxHwSamples = renderer.capabilities.isWebGL2 ? renderer.capabilities.maxSamples || 0 : 0;
  const sceneSamples = Math.min(profile.msaaSamples, maxHwSamples);

  const scenePass: Pass =
    sceneSamples > 0
      ? new MsaaScenePass(scene, camera, bufW, bufH, rtType, sceneSamples)
      : new RenderPass(scene, camera);
  composer.addPass(scenePass);

  const bloomScale = profile.bloomScale;
  const applyBloomSize = (w: number, h: number, pr: number) => {
    const bw = Math.max(2, Math.floor(w * pr * bloomScale));
    const bh = Math.max(2, Math.floor(h * pr * bloomScale));
    bloomPass.setSize(bw, bh);
  };

  // Tight, clean HDR bloom: glowing neon tubes & energy cores without foggy washout
  const bloomThreshold = useHalfFloat ? 0.8 : 0.7;
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(2, Math.floor(bufW * bloomScale)), Math.max(2, Math.floor(bufH * bloomScale))),
    profile.bloomStrength,
    0.22,
    bloomThreshold,
  );
  bloomPass.enabled = profile.bloomEnabled;
  composer.addPass(bloomPass);
  // EffectComposer.addPass resets pass size to full buffer; re-apply scaled mip resolution explicitly
  applyBloomSize(safeW, safeH, pixelRatio);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // Fallback FXAA only when hardware WebGL2 MSAA is unavailable
  let fxaaPass: ShaderPass | null = null;
  const updateFxaaResolution = (w: number, h: number, pr: number) => {
    if (!fxaaPass) return;
    const res = fxaaPass.uniforms.resolution?.value as THREE.Vector2 | undefined;
    res?.set(1 / Math.max(1, w * pr), 1 / Math.max(1, h * pr));
  };
  if (sceneSamples === 0) {
    fxaaPass = new ShaderPass(FXAAShader);
    updateFxaaResolution(safeW, safeH, pixelRatio);
    composer.addPass(fxaaPass);
  }

  const chromaticPass = new ShaderPass(ChromaticVignetteShader);
  composer.addPass(chromaticPass);

  let chroma = 0;
  let whiteFlash = 0;
  let fallbackDirectRender = false;

  return {
    composer,
    bloomPass,
    render() {
      if (fallbackDirectRender) {
        renderer.render(scene, camera);
        return;
      }
      try {
        composer.render();
      } catch {
        // Graceful Safari / low-memory fallback so the board never disappears
        fallbackDirectRender = true;
        renderer.render(scene, camera);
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
      chromaticPass.uniforms.uAmount!.value = chroma > 0.005 ? chroma * 5.0 : 0;
      chromaticPass.uniforms.uVignette!.value = 0.92 + chroma * 0.45;
      chromaticPass.uniforms.uFlash!.value = whiteFlash;
      chromaticPass.uniforms.uTime!.value = time;
    },
    resize(w, h, pr) {
      const rw = Math.max(1, Math.floor(w));
      const rh = Math.max(1, Math.floor(h));
      composer.setPixelRatio(pr);
      composer.setSize(rw, rh);
      applyBloomSize(rw, rh, pr);
      updateFxaaResolution(rw, rh, pr);
    },
    dispose() {
      scenePass.dispose();
      bloomPass.dispose();
      outputPass.dispose();
      fxaaPass?.dispose();
      chromaticPass.dispose();
      composer.dispose();
      renderTarget.dispose();
    },
  };
}
