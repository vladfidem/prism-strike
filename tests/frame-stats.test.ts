import { describe, expect, it, vi } from 'vitest';
import { FrameStats, PerfMonitor, isPerfOverlayEnabled } from '../src/scene/perf-monitor';

it('reports rendered FPS, activity, quality and antialiasing without mixing idle samples into play', () => {
  const pre = { textContent: '', setAttribute: vi.fn() };
  vi.stubGlobal('document', {
    documentElement: { lang: 'en' }, createElement: () => pre, body: { appendChild: vi.fn() },
  });
  try {
    const perf = new PerfMonitor(undefined, '?perf=1');
    const metrics = {
      dpr: 1.5, bufWidth: 2160, bufHeight: 1350, drawCalls: 161, triangles: 72153,
      governorLabel: 'AUTO:1.50', msaaSamples: 2, preset: 'auto' as const, idle: true,
    };
    const readMetrics = vi.fn(() => metrics);
    for (let i = 0; i <= 60; i++) perf.recordRefresh(i * 1000 / 120);
    perf.recordFrame(500, 1000 / 30, readMetrics);
    expect(pre.textContent).toContain('FPS 30/120Hz');
    expect(pre.textContent).toContain('MSAA 2×');
    expect(pre.textContent).toContain('Auto');
    expect(pre.textContent).toContain('Idle');
    perf.recordFrame(533, 1000 / 30, readMetrics);
    expect(readMetrics).toHaveBeenCalledOnce();
    perf.reset();
    perf.recordFrame(800, 1000 / 60, () => ({ ...metrics, msaaSamples: 0, idle: false }));
    expect(pre.textContent).toContain('FPS 60');
    expect(pre.textContent).toContain('Active');
    expect(pre.textContent).toContain('FXAA');
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('FrameStats sliding window metrics', () => {
  it('returns empty zeroed stats with 60Hz fallback before any frames are recorded', () => {
    const stats = new FrameStats();
    const snap = stats.getSnapshot();
    expect(snap.sampleCount).toBe(0);
    expect(snap.avgMs).toBe(0);
    expect(snap.fps).toBe(0);
    expect(snap.p95Ms).toBe(0);
    expect(snap.longFrames).toBe(0);
    expect(snap.estimatedRefreshHz).toBe(60);
  });

  it('computes average, FPS, p95, and long-frame count (>34ms) accurately', () => {
    const stats = new FrameStats(100);
    // 95 frames at 16ms, 5 frames at 40ms
    for (let i = 0; i < 95; i += 1) {
      stats.record(16);
    }
    for (let i = 0; i < 5; i += 1) {
      stats.record(40);
    }

    const snap = stats.getSnapshot();
    expect(snap.sampleCount).toBe(100);
    // (95 * 16 + 5 * 40) / 100 = 17.2ms
    expect(snap.avgMs).toBeCloseTo(17.2, 2);
    expect(snap.fps).toBeCloseTo(1000 / 17.2, 1);
    expect(snap.p95Ms).toBeGreaterThanOrEqual(16);
    expect(snap.p95Ms).toBeLessThanOrEqual(40);
    expect(snap.longFrames).toBe(5);
  });

  it('uses a fixed sliding window of 120 frames by default and evicts older samples', () => {
    const stats = new FrameStats();
    // Push 120 slow frames (45ms)
    for (let i = 0; i < 120; i += 1) {
      stats.record(45);
    }
    expect(stats.getSnapshot().longFrames).toBe(120);

    // Push 120 smooth frames (16.67ms) — should completely evict the old spikes
    for (let i = 0; i < 120; i += 1) {
      stats.record(16.67);
    }
    const snap = stats.getSnapshot();
    expect(snap.sampleCount).toBe(120);
    expect(snap.longFrames).toBe(0);
    expect(snap.avgMs).toBeCloseTo(16.67, 2);
    expect(snap.p95Ms).toBeCloseTo(16.67, 2);
  });

  it('estimates display refresh rate from the median of minimum intervals while rejecting single glitches', () => {
    // 60Hz display with one 3ms glitch and some 22ms frames
    const stats60 = new FrameStats(60);
    stats60.record(3.0);
    for (let i = 0; i < 45; i += 1) {
      stats60.record(16.67);
    }
    for (let i = 0; i < 14; i += 1) {
      stats60.record(22.0);
    }
    expect(stats60.getSnapshot().estimatedRefreshHz).toBe(60);

    // 120Hz ProMotion display under occasional load
    const stats120 = new FrameStats(60);
    for (let i = 0; i < 20; i += 1) {
      stats120.record(8.33);
    }
    for (let i = 0; i < 40; i += 1) {
      stats120.record(12.5);
    }
    expect(stats120.getSnapshot().estimatedRefreshHz).toBe(120);

    // Overloaded GPU stuck at 30fps or 20fps must still floor at 60Hz so adaptive DPR steps down
    const overloaded30 = new FrameStats(60);
    for (let i = 0; i < 60; i += 1) {
      overloaded30.record(33.33);
    }
    expect(overloaded30.getSnapshot().estimatedRefreshHz).toBe(60);

    const overloaded20 = new FrameStats(60);
    for (let i = 0; i < 60; i += 1) {
      overloaded20.record(50.0);
    }
    expect(overloaded20.getSnapshot().estimatedRefreshHz).toBe(60);
  });

  it('ignores non-finite or non-positive frame durations and supports reset', () => {
    const stats = new FrameStats(30);
    stats.record(0);
    stats.record(-5);
    stats.record(Number.NaN);
    stats.record(Number.POSITIVE_INFINITY);
    expect(stats.getSnapshot().sampleCount).toBe(0);

    stats.record(16.5);
    expect(stats.getSnapshot().sampleCount).toBe(1);
    stats.reset();
    expect(stats.getSnapshot().sampleCount).toBe(0);
  });

  it('activates perf overlay strictly when ?perf=1 is present', () => {
    expect(isPerfOverlayEnabled('?perf=1')).toBe(true);
    expect(isPerfOverlayEnabled('?room=ABCD&perf=1')).toBe(true);
    expect(isPerfOverlayEnabled('?perf=0')).toBe(false);
    expect(isPerfOverlayEnabled('?perf=true')).toBe(false);
    expect(isPerfOverlayEnabled('')).toBe(false);
  });
});
