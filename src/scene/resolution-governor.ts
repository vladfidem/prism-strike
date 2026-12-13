export interface ResolutionGovernorConfig {
  floor: number;
  ceiling: number;
  start: number;
  enabled: boolean;
  step?: number;
  warmupSec?: number;
  downWindowSec?: number;
  upWindowSec?: number;
  sawtoothLockSec?: number;
  spikeThresholdMs?: number;
}

function roundDpr(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Pure adaptive DPR controller with hysteresis, spike rejection, and anti-sawtooth ceiling lock.
 * Keeps frame pacing smooth on both 60Hz (e.g. iPhone 12) and 120Hz ProMotion (e.g. iPhone 17)
 * displays while maximizing crispness up to native pixel ratio.
 */
export class ResolutionGovernor {
  private floor: number;
  private ceiling: number;
  private effectiveCeiling: number;
  private current: number;
  private enabled: boolean;

  private readonly step: number;
  private readonly warmupSec: number;
  private readonly downWindowSec: number;
  private readonly upWindowSec: number;
  private readonly sawtoothLockSec: number;
  private readonly spikeThresholdMs: number;

  private warmupRemaining: number;
  private emaFrameMs: number | null = null;
  private overDurationSec = 0;
  private underDurationSec = 0;
  private sinceLastStepUpSec: number | null = null;
  private locked = false;

  constructor(config: ResolutionGovernorConfig) {
    this.step = Math.max(0.05, config.step ?? 0.25);
    this.warmupSec = Math.max(0, config.warmupSec ?? 2.0);
    this.downWindowSec = Math.max(0.2, config.downWindowSec ?? 1.5);
    this.upWindowSec = Math.max(1.0, config.upWindowSec ?? 6.0);
    this.sawtoothLockSec = Math.max(1.0, config.sawtoothLockSec ?? 5.0);
    this.spikeThresholdMs = Math.max(30, config.spikeThresholdMs ?? 100);

    this.floor = roundDpr(Math.max(1, config.floor));
    this.ceiling = roundDpr(Math.max(this.floor, config.ceiling));
    this.effectiveCeiling = this.ceiling;
    this.current = roundDpr(clamp(config.start, this.floor, this.ceiling));
    this.enabled = config.enabled;
    this.warmupRemaining = this.warmupSec;
  }

  getCurrentDpr(): number {
    return this.current;
  }

  getEffectiveCeiling(): number {
    return this.effectiveCeiling;
  }

  isLocked(): boolean {
    return this.locked;
  }

  isWarmingUp(): boolean {
    return this.enabled && this.warmupRemaining > 0;
  }

  getStatusLabel(): string {
    if (!this.enabled) return `FIX:${this.current.toFixed(2)}`;
    if (this.locked) return `LOCK:${this.current.toFixed(2)}`;
    if (this.warmupRemaining > 0) return `WARM:${this.current.toFixed(2)}`;
    return `AUTO:${this.current.toFixed(2)}`;
  }

  /** Re-enters warmup after viewport resize or tab resume without discarding learned ceiling lock. */
  notifyResize(): void {
    this.warmupRemaining = this.warmupSec;
    this.emaFrameMs = null;
    this.overDurationSec = 0;
    this.underDurationSec = 0;
  }

  /** Resets bounds and learned ceiling when the user switches quality preset or device bounds change. */
  reconfigure(config: Pick<ResolutionGovernorConfig, 'floor' | 'ceiling' | 'start' | 'enabled'>): number {
    this.floor = roundDpr(Math.max(1, config.floor));
    this.ceiling = roundDpr(Math.max(this.floor, config.ceiling));
    this.effectiveCeiling = this.ceiling;
    this.current = roundDpr(clamp(config.start, this.floor, this.ceiling));
    this.enabled = config.enabled;
    this.locked = false;
    this.sinceLastStepUpSec = null;
    this.notifyResize();
    return this.current;
  }

  /**
   * Advances the governor by one frame.
   * Returns the new DPR when a resolution change should be applied, or `null` when unchanged.
   */
  update(dtMs: number, displayIntervalMs: number, hidden = false): number | null {
    if (!this.enabled) return null;
    if (hidden) {
      this.notifyResize();
      return null;
    }
    if (!Number.isFinite(dtMs) || dtMs <= 0) return null;
    // Ignore isolated hitches/GC pauses >100ms — those are not steady GPU overload
    if (dtMs > this.spikeThresholdMs) return null;

    const dtSec = dtMs / 1000;
    if (this.sinceLastStepUpSec !== null) {
      this.sinceLastStepUpSec += dtSec;
    }

    if (this.warmupRemaining > 0) {
      this.warmupRemaining = Math.max(0, this.warmupRemaining - dtSec);
      return null;
    }

    const targetMs =
      Number.isFinite(displayIntervalMs) && displayIntervalMs > 2 ? displayIntervalMs : 1000 / 60;

    if (this.emaFrameMs === null) {
      this.emaFrameMs = dtMs;
    } else {
      const alpha = 1 - Math.exp(-dtSec / 0.35);
      this.emaFrameMs += (dtMs - this.emaFrameMs) * alpha;
    }

    const overLimit = targetMs * 1.2;
    // VSync-locked browsers deliver ~1.0× displayIntervalMs even with abundant GPU headroom,
    // so steady pacing within 1.05× (with no dropped frames >1.25×) counts as clean headroom.
    const smoothLimit = targetMs * 1.05;
    const dropSpike = dtMs > targetMs * 1.25;

    if (this.emaFrameMs > overLimit) {
      this.overDurationSec += dtSec;
      this.underDurationSec = 0;

      if (this.overDurationSec >= this.downWindowSec && this.current > this.floor) {
        const next = roundDpr(Math.max(this.floor, this.current - this.step));
        if (next !== this.current) {
          this.current = next;
          if (this.sinceLastStepUpSec !== null && this.sinceLastStepUpSec <= this.sawtoothLockSec) {
            this.locked = true;
            this.effectiveCeiling = this.current;
          }
          this.sinceLastStepUpSec = null;
          this.notifyResize();
          return this.current;
        }
      }
      return null;
    }

    // Cool down over-budget counter inside the neutral band
    this.overDurationSec = Math.max(0, this.overDurationSec - dtSec * 0.5);

    if (this.current < this.effectiveCeiling && this.emaFrameMs <= smoothLimit && !dropSpike) {
      this.underDurationSec += dtSec;
      if (this.underDurationSec >= this.upWindowSec) {
        const next = roundDpr(Math.min(this.effectiveCeiling, this.current + this.step));
        if (next !== this.current) {
          this.current = next;
          this.sinceLastStepUpSec = 0;
          this.notifyResize();
          return this.current;
        }
      }
    } else if (dropSpike || this.emaFrameMs > smoothLimit) {
      this.underDurationSec = 0;
    }

    return null;
  }
}
