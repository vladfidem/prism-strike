import { describe, expect, it } from 'vitest';
import { FramePacer } from '../src/scene/frame-pacer';

describe('Frame pacing', () => {
  it.each([20, 60, 90, 120, 144])('keeps full active speed on fixed presets and caps idle at 30 FPS at %i Hz', (hz) => {
    const pacer = new FramePacer();
    pacer.wake(0);
    let active = 0;
    let idle = 0;
    for (let i = 0; i < hz * 4; i++) {
      if (!pacer.shouldRender(i * 1000 / hz, null)) continue;
      if (pacer.isIdle()) idle++;
      else active++;
    }
    expect(active).toBe(3 * hz);
    expect(idle).toBe(Math.min(hz, 30));
    expect(pacer.shouldRender(4000, null, true)).toBe(true);
    expect(pacer.isIdle()).toBe(false);
  });

  it.each([60, 90, 120, 144])('renders 60 active and 30 idle frames per second at %i Hz', (hz) => {
    const pacer = new FramePacer();
    pacer.wake(0);
    const frames = [0, 0, 0, 0];
    for (let i = 0; i < hz * 4; i++) {
      if (pacer.shouldRender(i * 1000 / hz, 60)) frames[Math.floor(i / hz)]!++;
    }
    expect(frames).toEqual([60, 60, 60, 30]);
    expect(pacer.isIdle()).toBe(true);
  });

  it('wakes on the next refresh and never lets a stream of input bypass the active cap', () => {
    const pacer = new FramePacer();
    pacer.wake(0);
    expect(pacer.shouldRender(3000, 60)).toBe(true);
    pacer.wake(3002);
    expect(pacer.shouldRender(3008, 60)).toBe(true);
    expect(pacer.isIdle()).toBe(false);
    pacer.wake(3012);
    expect(pacer.shouldRender(3016, 60)).toBe(false);
    expect(pacer.shouldRender(3025, 60)).toBe(true);
  });

  it('renders through ongoing effects, then resumes idle and respects a fixed preset', () => {
    const pacer = new FramePacer();
    pacer.wake(0);
    pacer.shouldRender(3500, 60, true);
    expect(pacer.isIdle()).toBe(false);
    pacer.shouldRender(6600, 60);
    expect(pacer.isIdle()).toBe(true);
    pacer.wake(6606);
    expect(pacer.shouldRender(6608, null)).toBe(true);
    expect(pacer.shouldRender(6616, null)).toBe(true);
    expect(pacer.isIdle()).toBe(false);
  });
});
