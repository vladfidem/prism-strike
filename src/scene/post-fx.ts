import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

const ChromaticVignetteShader = {
  uniforms: {
    tDiffuse: { value: null },
    uAberration: { value: 0.0005 },
    uVignette: { value: 0.42 },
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
      float vig = smoothstep(0.96, 0.34, dist);
      vec3 edgeTint = vec3(0.018, 0.025, 0.06);
      color = mix(edgeTint, color, mix(1.0, vig, uVignette));

      // Ultra-fine dithering grain to keep atmospheric bloom smooth
      float grain = (hash(vUv * 512.0 + fract(uTime)) - 0.5) * 0.012;
      color = max(color + grain, 0.0);

      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

export interface PostFxRig {
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  spikeAberration: (amount: number) => void;
  update: (time: number, dt: number) => void;
  resize: (width: number, height: number, pixelRatio: number) => void;
  dispose: () => void;
}

export function createPostFxRig(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): PostFxRig {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));

  const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.44, 0.34, 0.62);
  composer.addPass(bloomPass);

  const chromaticPass = new ShaderPass(ChromaticVignetteShader);
  composer.addPass(chromaticPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  let aberrationExtra = 0;

  return {
    composer,
    bloomPass,
    spikeAberration(amount) {
      aberrationExtra = Math.min(0.022, Math.max(aberrationExtra, amount));
    },
    update(time, dt) {
      aberrationExtra = Math.max(0, aberrationExtra - dt * 0.048);
      chromaticPass.uniforms.uAberration!.value = 0.00055 + aberrationExtra;
      chromaticPass.uniforms.uTime!.value = time;
    },
    resize(w, h, pixelRatio) {
      composer.setPixelRatio(pixelRatio);
      composer.setSize(w, h);
      bloomPass.resolution.set(w, h);
    },
    dispose() {
      bloomPass.dispose();
      chromaticPass.dispose();
      outputPass.dispose();
      composer.dispose();
    },
  };
}
