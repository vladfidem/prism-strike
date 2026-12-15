import { describe, expect, it } from 'vitest';
import { ResolutionGovernor } from '../src/scene/resolution-governor';

describe('ResolutionGovernor adaptive DPR scaling', () => {
  const FRAME_60 = 1000 / 60; // 16.67ms
  const FRAME_120 = 1000 / 120; // 8.33ms

  function runFrames(gov: ResolutionGovernor, count: number, dtMs: number, displayMs: number, hidden = false): number[] {
    const changes: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const next = gov.update(dtMs, displayMs, hidden);
      if (next !== null) changes.push(next);
    }
    return changes;
  }

  it('ignores load during the initial 750ms warmup and steps down after 1s of sustained overload', () => {
    const gov = new ResolutionGovernor({ floor: 1.5, ceiling: 3.0, start: 2.5, enabled: true });
    expect(gov.getCurrentDpr()).toBe(2.5);

    // Warmup plus just under one second of overload.
    const duringWarmup = runFrames(gov, 67, 26, FRAME_60); // 1.742s
    expect(duringWarmup).toEqual([]);
    expect(gov.getCurrentDpr()).toBe(2.5);

    // The next frame finishes the downshift window.
    const afterWarmup = runFrames(gov, 1, 26, FRAME_60);
    expect(afterWarmup).toEqual([2.25]);
    expect(gov.getCurrentDpr()).toBe(2.25);
  });

  it('ignores isolated spikes >100ms and hidden-tab frames without lowering resolution', () => {
    const gov = new ResolutionGovernor({ floor: 1.5, ceiling: 3.0, start: 2.5, enabled: true });

    // Pass warmup smoothly
    runFrames(gov, 130, FRAME_60, FRAME_60);
    expect(gov.getCurrentDpr()).toBe(2.5);

    // Inject several isolated 250ms hitches mixed with normal frames
    for (let i = 0; i < 10; i += 1) {
      expect(gov.update(250, FRAME_60)).toBeNull();
      expect(gov.update(FRAME_60, FRAME_60)).toBeNull();
    }
    expect(gov.getCurrentDpr()).toBe(2.5);

    // Hidden tab frames must reset state to warmup without stepping down
    expect(runFrames(gov, 40, 45, FRAME_60, true)).toEqual([]);
    expect(gov.getCurrentDpr()).toBe(2.5);
  });

  it('responds to sustained frames over 100ms even during warmup', () => {
    const gov = new ResolutionGovernor({ floor: 1, ceiling: 2, start: 1.5, enabled: true });
    expect(runFrames(gov, 22, 130, FRAME_60)).toEqual([1.25]);
    expect(runFrames(gov, 22, 130, FRAME_60)).toEqual([1]);
  });

  it('steps up after 6s of smooth headroom on both 60Hz VSync and 120Hz ProMotion displays', () => {
    // 60Hz VSync-locked iPhone 12 (rAF delivers ~16.67ms when GPU has headroom)
    const gov60 = new ResolutionGovernor({ floor: 1.5, ceiling: 3.0, start: 2.5, enabled: true });
    runFrames(gov60, 48, FRAME_60, FRAME_60); // 0.8s warmup
    expect(gov60.getCurrentDpr()).toBe(2.5);

    const up60 = runFrames(gov60, 380, FRAME_60, FRAME_60); // ~6.33s smooth
    expect(up60).toEqual([2.75]);
    expect(gov60.getCurrentDpr()).toBe(2.75);

    // 120Hz ProMotion iPhone 17 (rAF delivers ~8.33ms)
    const gov120 = new ResolutionGovernor({ floor: 1.5, ceiling: 3.0, start: 2.5, enabled: true });
    runFrames(gov120, 96, FRAME_120, FRAME_120); // 0.8s warmup
    const up120 = runFrames(gov120, 750, FRAME_120, FRAME_120); // ~6.25s smooth
    expect(up120).toEqual([2.75]);
  });

  it('locks the ceiling to prevent sawtooth oscillation when a step-up quickly triggers a step-down', () => {
    const gov = new ResolutionGovernor({ floor: 1.5, ceiling: 3.0, start: 2.5, enabled: true });

    // Warmup + smooth headroom (6.2s) -> steps up 2.5 -> 2.75
    runFrames(gov, 125, FRAME_60, FRAME_60);
    expect(runFrames(gov, 380, FRAME_60, FRAME_60)).toEqual([2.75]);

    // Immediately overloaded at 2.75 (within the 5s lock window) -> steps back down to 2.5 and LOCKS
    const down = runFrames(gov, 84, 26, FRAME_60); // 2.18s
    expect(down).toEqual([2.5]);
    expect(gov.isLocked()).toBe(true);
    expect(gov.getEffectiveCeiling()).toBe(2.5);

    // Even after 15 seconds of smooth 60fps, must NOT step back up to 2.75 (zero sawtooth!)
    const later = runFrames(gov, 900, FRAME_60, FRAME_60);
    expect(later).toEqual([]);
    expect(gov.getCurrentDpr()).toBe(2.5);
  });

  it('respects floor/ceiling bounds, pauses after resize notification, and stays fixed when disabled', () => {
    const gov = new ResolutionGovernor({ floor: 1.5, ceiling: 2.0, start: 1.75, enabled: true });

    // Warmup + sustained overload drops to floor 1.5 and never goes below
    runFrames(gov, 125, FRAME_60, FRAME_60);
    expect(runFrames(gov, 120, 30, FRAME_60)).toEqual([1.5]);
    expect(runFrames(gov, 300, 30, FRAME_60)).toEqual([]);
    expect(gov.getCurrentDpr()).toBe(1.5);

    // Resize triggers fresh warmup so a 1.6s slow burst right after resize does not drop immediately
    const gov2 = new ResolutionGovernor({ floor: 1.5, ceiling: 3.0, start: 2.5, enabled: true });
    runFrames(gov2, 130, FRAME_60, FRAME_60); // out of warmup
    gov2.notifyResize();
    expect(runFrames(gov2, 65, 26, FRAME_60)).toEqual([]); // 1.69s, below the combined warmup and overload window

    // Disabled (fixed preset) never changes DPR
    const fixed = new ResolutionGovernor({ floor: 3.0, ceiling: 3.0, start: 3.0, enabled: false });
    expect(runFrames(fixed, 400, 35, FRAME_60)).toEqual([]);
    expect(fixed.getCurrentDpr()).toBe(3.0);
  });

  it('detects steady 30Hz OS cap (iPhone Low Power Mode) when probe step-downs do not change cadence and restores DPR', () => {
    const gov = new ResolutionGovernor({ floor: 1.5, ceiling: 3.0, start: 2.5, enabled: true });
    const FRAME_30 = 1000 / 30; // 33.33ms

    // Warmup + 1s steady 30Hz -> probe step 1: 2.5 -> 2.25
    expect(runFrames(gov, 56, FRAME_30, FRAME_60)).toEqual([2.25]);
    // Warmup + 1s still rock-steady 30Hz -> probe step 2: 2.25 -> 2.0
    expect(runFrames(gov, 56, FRAME_30, FRAME_60)).toEqual([2.0]);
    // Warmup + 1s STILL rock-steady 30Hz despite -36% pixels -> detects external 30Hz cap & restores 2.5!
    expect(runFrames(gov, 56, FRAME_30, FRAME_60)).toEqual([2.5]);
    expect(gov.isExternalCap30Hz()).toBe(true);
    expect(gov.getStatusLabel()).toBe('CAP30:2.50');

    // Stays crisp (and can even step up toward ceiling) while rock-steady at 30Hz
    const upInLpm = runFrames(gov, 270, FRAME_30, FRAME_60); // warmup + smooth 30Hz
    expect(upInLpm).toEqual([2.75]);
    expect(gov.getCurrentDpr()).toBe(2.75);

    // Turning off Low Power Mode (frames jump back to 60Hz) clears CAP30 automatically
    runFrames(gov, 10, FRAME_60, FRAME_60);
    expect(gov.isExternalCap30Hz()).toBe(false);
    expect(gov.getStatusLabel()).toMatch(/^WARM:|^AUTO:/);
  });

  it('does NOT misclassify VSync-quantized 60Hz GPU overload as 30Hz cap when lowering DPR restores 60fps', () => {
    const gov = new ResolutionGovernor({ floor: 1.5, ceiling: 3.0, start: 2.5, enabled: true });
    const FRAME_30 = 1000 / 30;

    // GPU overloaded at 2.5 and 2.25 (VSync quantized to 33.33ms) -> steps down to 2.0
    expect(runFrames(gov, 56, FRAME_30, FRAME_60)).toEqual([2.25]);
    expect(runFrames(gov, 56, FRAME_30, FRAME_60)).toEqual([2.0]);

    // At 2.0 GPU finishes within 16.67ms -> rAF returns to 60fps; must NOT trigger CAP30!
    runFrames(gov, 200, FRAME_60, FRAME_60);
    expect(gov.isExternalCap30Hz()).toBe(false);
    expect(gov.getCurrentDpr()).toBe(2.0);
  });
});
