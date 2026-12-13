import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import type { ResolvedQualityProfile } from './quality';

/**
 * Display-space filmic post pass: subtle radial chromatic aberration (spikes on impacts),
 * deep optical vignette, screen impact flash, ultra-fine grain, and delicate scanlines.
 */
const ChromaticVignetteShader = {
  uniforms: {
    tDiffuse: { value: null },
    uAmount: { value: 0.06 },
    uVignette: { value: 0.94 },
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
      vec2 dir = centered / max(r, 0.0001);
      float ca = uAmount * (0.0009 + r * r * 0.022);

      vec3 color;
      color.r = texture2D(tDiffuse, vUv + dir * ca).r;
      color.g = texture2D(tDiffuse, vUv).g;
      color.b = texture2D(tDiffuse, vUv - dir * ca).b;

      // Deep edge vignette to frame the floating matrices
      float vig = smoothstep(0.98, 0.28, r * uVignette);
      color *= mix(0.28, 1.0, vig);

      // Impact screen flash (brightest at edges for kinetic punch)
      color += uFlash * vec3(1.0, 0.88, 1.0) * (0.35 + 0.65 * (1.0 - vig));

      // Ultra-fine dithering grain & whisper-subtle scanlines (no aliasing moire)
      float grain = (hash(vUv * 821.0 + fract(uTime) * 59.0) - 0.5) * 0.012;
      color += grain;
      color *= 0.996 + 0.004 * sin(vUv.y * 720.0);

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
  const useHalfFloat = supportsHalfFloatRenderTarget(renderer);

  // Single-sample HDR render target (zero MSAA ping-pong resolve overhead = 3-5x faster GPU throughput)
  const renderTarget = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(safeW * pixelRatio)),
    Math.max(1, Math.floor(safeH * pixelRatio)),
    {
      type: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: 0,
      depthBuffer: true,
      stencilBuffer: false,
    },
  );

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(safeW, safeH);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomScale = profile.bloomScale;
  const applyBloomSize = (w: number, h: number, pr: number) => {
    const bw = Math.max(2, Math.floor(w * pr * bloomScale));
    const bh = Math.max(2, Math.floor(h * pr * bloomScale));
    bloomPass.setSize(bw, bh);
  };

  // Tight, velvety HDR bloom: crisp glowing neon lines & energy cores without foggy washout
  const bloomThreshold = useHalfFloat ? 0.8 : 0.7;
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(2, Math.floor(safeW * pixelRatio * bloomScale)), Math.max(2, Math.floor(safeH * pixelRatio * bloomScale))),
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

  // Zero-MSAA-resolve display-space anti-aliasing: SMAA on high tier (razor-sharp text + smooth diagonals),
  // ultra-fast single-pass FXAA on medium/mobile or non-HalfFloat devices.
  const useSmaa = profile.aaMode === 'smaa' && useHalfFloat;
  let smaaPass: SMAAPass | null = null;
  let fxaaPass: ShaderPass | null = null;

  const updateFxaaResolution = (w: number, h: number, pr: number) => {
    if (!fxaaPass) return;
    const res = fxaaPass.uniforms.resolution?.value as THREE.Vector2 | undefined;
    res?.set(1 / Math.max(1, w * pr), 1 / Math.max(1, h * pr));
  };

  if (useSmaa) {
    smaaPass = new SMAAPass(
      Math.max(1, Math.floor(safeW * pixelRatio)),
      Math.max(1, Math.floor(safeH * pixelRatio)),
    );
    composer.addPass(smaaPass);
  } else {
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
      chromaticPass.uniforms.uAmount!.value = 0.06 + chroma * 5.0;
      chromaticPass.uniforms.uVignette!.value = 0.94 + chroma * 0.45;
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
      renderPass.dispose();
      bloomPass.dispose();
      outputPass.dispose();
      smaaPass?.dispose();
      fxaaPass?.dispose();
      chromaticPass.dispose();
      composer.dispose();
      renderTarget.dispose();
    },
  };
}
