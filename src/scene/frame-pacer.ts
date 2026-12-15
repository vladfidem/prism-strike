const IDLE_DELAY_MS = 3000;
const IDLE_FPS = 30;

/** Schedules draws on rAF timestamps, independently of the simulation clock. */
export class FramePacer {
  private activeUntil = 0;
  private nextDraw = 0;
  private idle = false;

  wake(now: number): void {
    this.activeUntil = now + IDLE_DELAY_MS;
  }

  isIdle(): boolean {
    return this.idle;
  }

  shouldRender(now: number, activeFps: number | null, busy = false): boolean {
    if (activeFps === null) {
      this.idle = false;
      this.nextDraw = 0;
      return true;
    }
    if (busy) this.wake(now);
    const idle = now >= this.activeUntil;
    if (this.idle !== idle) this.nextDraw = now;
    this.idle = idle;
    if (now + 1 < this.nextDraw) return false;
    const interval = 1000 / (this.idle ? IDLE_FPS : activeFps);
    // Preserve the fractional remainder on 90/144 Hz displays, but never catch up after a stall.
    if (now - this.nextDraw >= interval) this.nextDraw = now;
    this.nextDraw += interval;
    return true;
  }
}
