import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import type { ResolvedQualityProfile } from './quality';

const ChromaticVignetteShader = {
  uniforms: {
    tDiffuse: { value: null },
    uAberration: { value: 0.0005 },
    uVignette: { value: 0.38 },
    uTime: { value: 0 },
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
    uniform float uAberration;
    uniform float uVignette;
    uniform float uTime;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float dist = length(centered);
      vec2 dir = dist > 0.0001 ? centered / dist : vec2(0.0);
      float offset = uAberration * pow(dist * 1.45, 1.35);

      float r = texture2D(tDiffuse, vUv + dir * offset).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - dir * offset).b;
      vec3 color = vec3(r, g, b);

      // Subtle optical indigo edge vignette
      float vig = smoothstep(0.98, 0.34, dist);
      vec3 edgeTint = vec3(0.016, 0.024, 0.058);
      color = mix(edgeTint, color, mix(1.0, vig, uVignette));

      // Ultra-fine dithering grain to keep atmospheric bloom band-free
      float grain = (hash(vUv * 512.0 + fract(uTime)) - 0.5) * 0.009;
      color = max(color + grain, 0.0);

      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

export interface PostFxRig {
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  render: () => void;
  spikeAberration: (amount: number) => void;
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
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const maxSamples = renderer.capabilities.maxSamples ?? 0;
  const effectiveSamples = isWebGL2 ? Math.min(profile.msaaSamples, maxSamples) : 0;
  const useHalfFloat = supportsHalfFloatRenderTarget(renderer);

  const renderTarget = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(safeW * pixelRatio)),
    Math.max(1, Math.floor(safeH * pixelRatio)),
    {
      type: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      samples: effectiveSamples,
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
  const bloomW = Math.max(2, Math.floor(safeW * bloomScale));
  const bloomH = Math.max(2, Math.floor(safeH * bloomScale));
  // With HDR HalfFloat render target, a slightly higher threshold keeps edges crisp and blooms only neon/plasma
  const bloomThreshold = useHalfFloat ? 0.78 : 0.66;
  const bloomStrength = profile.effectiveTier === 'high' ? 0.42 : 0.34;
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(bloomW, bloomH), bloomStrength, 0.38, bloomThreshold);
  bloomPass.enabled = profile.bloomEnabled;
  composer.addPass(bloomPass);

  const chromaticPass = new ShaderPass(ChromaticVignetteShader);
  composer.addPass(chromaticPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // Use FXAA pass when hardware MSAA is unavailable or explicitly requested on medium tier
  const useFxaa = effectiveSamples === 0 || profile.fxaaEnabled;
  const fxaaPass = new ShaderPass(FXAAShader);
  fxaaPass.enabled = useFxaa;
  fxaaPass.material.uniforms.resolution!.value.set(1 / (safeW * pixelRatio), 1 / (safeH * pixelRatio));
  composer.addPass(fxaaPass);

  let aberrationExtra = 0;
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
        // Graceful Safari/low-memory fallback so the game board never disappears
        fallbackDirectRender = true;
        renderer.render(scene, camera);
      }
    },
    spikeAberration(amount) {
      aberrationExtra = Math.min(0.022, Math.max(aberrationExtra, amount));
    },
    update(time, dt) {
      aberrationExtra = Math.max(0, aberrationExtra - dt * 0.048);
      chromaticPass.uniforms.uAberration!.value = 0.00045 + aberrationExtra;
      chromaticPass.uniforms.uTime!.value = time;
    },
    resize(w, h, pr) {
      const rw = Math.max(1, Math.floor(w));
      const rh = Math.max(1, Math.floor(h));
      composer.setPixelRatio(pr);
      composer.setSize(rw, rh);
      bloomPass.resolution.set(Math.max(2, Math.floor(rw * bloomScale)), Math.max(2, Math.floor(rh * bloomScale)));
      fxaaPass.material.uniforms.resolution!.value.set(1 / (rw * pr), 1 / (rh * pr));
    },
    dispose() {
      renderPass.dispose();
      bloomPass.dispose();
      chromaticPass.dispose();
      outputPass.dispose();
      fxaaPass.dispose();
      composer.dispose();
      renderTarget.dispose();
    },
  };
}
