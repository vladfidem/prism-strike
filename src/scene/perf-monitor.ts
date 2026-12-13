export interface FrameStatsSnapshot {
  sampleCount: number;
  avgMs: number;
  fps: number;
  p95Ms: number;
  longFrames: number;
  estimatedRefreshHz: number;
}

const STANDARD_REFRESH_RATES = [30, 60, 75, 90, 120, 144, 165, 240];
const LONG_FRAME_THRESHOLD_MS = 34;

function snapRefreshRate(rawHz: number): number {
  if (!Number.isFinite(rawHz) || rawHz <= 0) return 60;
  let closest = STANDARD_REFRESH_RATES[0]!;
  let minRelErr = Number.POSITIVE_INFINITY;
  for (let i = 0; i < STANDARD_REFRESH_RATES.length; i += 1) {
    const rate = STANDARD_REFRESH_RATES[i]!;
    const relErr = Math.abs(rawHz - rate) / rate;
    if (relErr < minRelErr) {
      minRelErr = relErr;
      closest = rate;
    }
  }
  if (minRelErr <= 0.12) return closest;
  return Math.max(15, Math.min(240, Math.round(rawHz)));
}

/**
 * Pure zero-allocation sliding-window frame timing collector.
 * Tracks average frame time, FPS, p95, long frames (>34ms), and estimated display refresh rate.
 */
export class FrameStats {
  private readonly samples: Float64Array;
  private readonly scratch: Float64Array;
  private readonly capacity: number;
  private cursor = 0;
  private count = 0;

  constructor(windowSize = 120) {
    this.capacity = Math.max(1, Math.floor(windowSize));
    this.samples = new Float64Array(this.capacity);
    this.scratch = new Float64Array(this.capacity);
  }

  record(dtMs: number): void {
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    this.samples[this.cursor] = dtMs;
    this.cursor = (this.cursor + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }
  }

  reset(): void {
    this.cursor = 0;
    this.count = 0;
  }

  getSampleCount(): number {
    return this.count;
  }

  getSnapshot(): FrameStatsSnapshot {
    const n = this.count;
    if (n === 0) {
      return {
        sampleCount: 0,
        avgMs: 0,
        fps: 0,
        p95Ms: 0,
        longFrames: 0,
        estimatedRefreshHz: 60,
      };
    }

    let sum = 0;
    let longFrames = 0;
    for (let i = 0; i < n; i += 1) {
      const v = this.samples[i]!;
      sum += v;
      if (v > LONG_FRAME_THRESHOLD_MS) longFrames += 1;
      this.scratch[i] = v;
    }

    const sorted = this.scratch.subarray(0, n);
    sorted.sort();

    const avgMs = sum / n;
    const fps = avgMs > 0 ? 1000 / avgMs : 0;
    const p95Index = Math.min(n - 1, Math.max(0, Math.ceil(n * 0.95) - 1));
    const p95Ms = sorted[p95Index]!;

    // Estimate display refresh cadence from median of lowest ~20% plausible frame intervals
    let validStart = 0;
    while (validStart < n && sorted[validStart]! < 2.0) {
      validStart += 1;
    }
    const validCount = n - validStart;
    let estimatedRefreshHz = 60;
    if (validCount > 0) {
      const minBand = Math.max(1, Math.min(validCount, Math.ceil(validCount * 0.2)));
      const medianIdx = validStart + Math.floor((minBand - 1) / 2);
      const minIntervalMs = sorted[medianIdx]!;
      estimatedRefreshHz = snapRefreshRate(1000 / minIntervalMs);
    }

    return {
      sampleCount: n,
      avgMs,
      fps,
      p95Ms,
      longFrames,
      estimatedRefreshHz,
    };
  }
}

export function isPerfOverlayEnabled(search?: string): boolean {
  const raw = search ?? (typeof window !== 'undefined' ? window.location.search : '');
  if (!raw) return false;
  return new URLSearchParams(raw).get('perf') === '1';
}

export interface PerfMetricsInput {
  dtMs: number;
  dpr: number;
  bufWidth: number;
  bufHeight: number;
  drawCalls: number;
  triangles: number;
  governorLabel: string;
}

/**
 * Lightweight dev HUD overlay activated strictly via `?perf=1`.
 * Updates textContent at 4 Hz to avoid adding measurement overhead.
 */
export class PerfMonitor {
  readonly stats: FrameStats;
  readonly enabled: boolean;

  private readonly el: HTMLPreElement | null = null;
  private lastPaintMs = 0;
  private cachedRefreshHz = 60;
  private framesSinceHzCheck = 0;

  constructor(container?: HTMLElement, search?: string) {
    this.stats = new FrameStats(120);
    this.enabled = isPerfOverlayEnabled(search);

    if (this.enabled && typeof document !== 'undefined') {
      const pre = document.createElement('pre');
      pre.className = 'perf-overlay';
      pre.setAttribute('aria-hidden', 'true');
      pre.style.cssText = [
        'position:fixed',
        'left:max(8px,env(safe-area-inset-left))',
        'bottom:max(74px,calc(env(safe-area-inset-bottom) + 64px))',
        'z-index:40',
        'margin:0',
        'padding:6px 8px',
        'pointer-events:none',
        'font:600 11px/1.35 "JetBrains Mono",ui-monospace,monospace',
        'color:#9ef8ff',
        'background:rgba(5,9,20,0.82)',
        'border:1px solid rgba(46,242,255,0.45)',
        'white-space:pre',
        'user-select:none',
      ].join(';');
      (container ?? document.body).appendChild(pre);
      this.el = pre;
    }
  }

  /** Records a frame interval cheaply (zero allocations) and periodically refreshes cached display Hz. */
  recordSample(dtMs: number): void {
    this.stats.record(dtMs);
    this.framesSinceHzCheck += 1;
    if (this.framesSinceHzCheck >= 30) {
      this.framesSinceHzCheck = 0;
      this.cachedRefreshHz = this.stats.getSnapshot().estimatedRefreshHz;
    }
  }

  getEstimatedRefreshHz(): number {
    return this.cachedRefreshHz;
  }

  paintIfDue(
    nowMs: number,
    dpr: number,
    bufWidth: number,
    bufHeight: number,
    drawCalls: number,
    triangles: number,
    governorLabel: string,
  ): void {
    if (!this.el) return;
    if (nowMs - this.lastPaintMs < 250) return;
    this.lastPaintMs = nowMs;

    const s = this.stats.getSnapshot();
    this.cachedRefreshHz = s.estimatedRefreshHz;
    this.framesSinceHzCheck = 0;
    const triK = triangles >= 1000 ? `${(triangles / 1000).toFixed(1)}k` : String(triangles);
    this.el.textContent =
      `FPS ${s.fps.toFixed(0)}/${s.estimatedRefreshHz}Hz | AVG ${s.avgMs.toFixed(1)}ms P95 ${s.p95Ms.toFixed(1)}ms >34:${s.longFrames}\n` +
      `DPR ${dpr.toFixed(2)} (${bufWidth}x${bufHeight}) | DC ${drawCalls} TRI ${triK} | GOV ${governorLabel}`;
  }

  recordFrame(
    nowMs: number,
    dtMs: number,
    dpr: number,
    bufWidth: number,
    bufHeight: number,
    drawCalls: number,
    triangles: number,
    governorLabel: string,
  ): void {
    this.recordSample(dtMs);
    this.paintIfDue(nowMs, dpr, bufWidth, bufHeight, drawCalls, triangles, governorLabel);
  }

  reset(): void {
    this.stats.reset();
    this.framesSinceHzCheck = 0;
  }

  dispose(): void {
    this.el?.remove();
  }
}
