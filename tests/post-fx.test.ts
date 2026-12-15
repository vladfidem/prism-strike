import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { computeBloomChainPlan, createPostFxRig } from '../src/scene/post-fx';
import { resolveQualityProfile } from '../src/scene/quality';

it('releases the intermediate HDR target when DPR drops and recreates it on demand', () => {
  const targets: THREE.WebGLRenderTarget[] = [];
  const renderer = {
    capabilities: { isWebGL2: true, maxSamples: 4 },
    getContext: () => ({ getExtension: () => ({}) }),
    setRenderTarget: (target: THREE.WebGLRenderTarget | null) => {
      if (target) targets.push(target);
    },
    autoClear: true,
    render: vi.fn(),
    clear: vi.fn(),
  };
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  const rig = createPostFxRig(renderer as unknown as THREE.WebGLRenderer, scene,
    new THREE.PerspectiveCamera(), 1440, 900, 2, resolveQualityProfile('auto'));
  rig.render();
  const half = targets.find(t => t.width === 1440)!;
  const disposed = vi.fn();
  half.addEventListener('dispose', disposed);
  rig.resize(1440, 900, 1);
  expect(disposed).toHaveBeenCalledOnce();
  targets.length = 0;
  rig.render();
  expect(targets.filter(t => t.width === 1440)).toHaveLength(1);
  rig.resize(1440, 900, 2);
  targets.length = 0;
  rig.render();
  expect(targets.some(t => t.width === 1440 && t !== half)).toBe(true);
  expect(renderer.clear).not.toHaveBeenCalled();
  expect(renderer.autoClear).toBe(true);
  rig.dispose();
});

describe('computeBloomChainPlan anti-aliasing downsample ratios', () => {
  it('enables intermediate 2:1 prefilter for iPhone 3x so no single step exceeds ~2.35:1', () => {
    const plan = computeBloomChainPlan(1170, 2532, 390, 844);
    expect(plan.baseW).toBe(254);
    expect(plan.baseH).toBe(549);
    expect(plan.useHalfPrefilter).toBe(true);
    expect(plan.halfW).toBe(585);
    expect(plan.halfH).toBe(1266);
    expect(plan.prefilterMaxRatio).toBeLessThanOrEqual(2.01);
    expect(plan.mip0MaxRatio).toBeLessThanOrEqual(2.35);
  });

  it('skips intermediate half prefilter when mobile DPR has stepped down to 1.5x', () => {
    const plan = computeBloomChainPlan(585, 1266, 390, 844);
    expect(plan.useHalfPrefilter).toBe(false);
    expect(plan.prefilterMaxRatio).toBeLessThanOrEqual(2.35);
    expect(plan.mip0MaxRatio).toBeLessThanOrEqual(2.35);
  });

  it('enables exact 2:1 + 2:1 chain on Retina 2x desktop and skips on 1x desktop', () => {
    const retina = computeBloomChainPlan(2880, 1800, 1440, 900);
    expect(retina.useHalfPrefilter).toBe(true);
    expect(retina.halfW).toBe(1440);
    expect(retina.halfH).toBe(900);
    expect(retina.prefilterMaxRatio).toBeCloseTo(2, 4);
    expect(retina.mip0MaxRatio).toBeCloseTo(2, 4);

    const std = computeBloomChainPlan(1440, 900, 1440, 900);
    expect(std.useHalfPrefilter).toBe(false);
    expect(std.prefilterMaxRatio).toBeCloseTo(2, 4);
  });

  it('keeps ratios bounded on high-res 4K and iPad Pro viewports', () => {
    const fourK = computeBloomChainPlan(4172, 2347, 2560, 1440);
    expect(fourK.useHalfPrefilter).toBe(true);
    expect(fourK.prefilterMaxRatio).toBeLessThanOrEqual(2.01);
    expect(fourK.mip0MaxRatio).toBeLessThanOrEqual(2.25);

    const ipad = computeBloomChainPlan(1833, 2445, 1024, 1366);
    expect(ipad.useHalfPrefilter).toBe(true);
    expect(ipad.prefilterMaxRatio).toBeLessThanOrEqual(2.01);
    expect(ipad.mip0MaxRatio).toBeLessThanOrEqual(2.0);
  });
});
