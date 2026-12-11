// Pure procedural Web Audio API sound engine (zero external audio files)

const PENTATONIC_HZ = [
  523.25, // C5
  622.25, // Eb5
  698.46, // F5
  783.99, // G5
  932.33, // Bb5
  1046.5, // C6
  1244.51, // Eb6
  1396.91, // F6
  1567.98, // G6
  1864.66, // Bb6
];

// Hypnotic 8-step minor synthwave bassline (Hz)
const BASS_PATTERN_HZ = [65.41, 65.41, 77.78, 65.41, 98.0, 98.0, 87.31, 77.78];

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted: boolean;
  private pulseActive = false;
  private tension = 0;
  private pulseStep = 0;
  private pulseTimer: number | null = null;
  private lastHoverAt = 0;

  constructor() {
    this.muted =
      typeof window !== 'undefined' && window.localStorage.getItem('prism-strike:muted') === '1';
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(next: boolean): void {
    this.muted = next;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('prism-strike:muted', next ? '1' : '0');
    }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(next ? 0 : 0.72, this.ctx.currentTime, 0.025);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
      this.playHover(4, 5);
    }
    return this.muted;
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      this.ctx = new AudioCtor();
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;

      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.72;
      this.master.connect(compressor);
      compressor.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 0.75);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    if (this.pulseActive && this.pulseTimer === null) {
      this.scheduleNextPulse();
    }
  }

  private ensureReady(): { ctx: AudioContext; out: GainNode } | null {
    if (this.muted || !this.ctx || !this.master || this.ctx.state !== 'running') {
      return null;
    }
    return { ctx: this.ctx, out: this.master };
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  setPulseState(active: boolean, tension: number): void {
    this.pulseActive = active;
    this.tension = Math.max(0, Math.min(1, tension));
    if (!active && this.pulseTimer !== null) {
      window.clearTimeout(this.pulseTimer);
      this.pulseTimer = null;
      return;
    }
    if (active && this.pulseTimer === null && this.ctx?.state === 'running') {
      this.scheduleNextPulse();
    }
  }

  private scheduleNextPulse(): void {
    if (!this.pulseActive) {
      this.pulseTimer = null;
      return;
    }
    const bpm = 94 + this.tension * 54;
    const eighthMs = (60 / bpm / 2) * 1000;
    this.playBassPulseNote();
    this.pulseTimer = window.setTimeout(() => {
      this.scheduleNextPulse();
    }, eighthMs);
  }

  private playBassPulseNote(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;
    const freq = BASS_PATTERN_HZ[this.pulseStep % BASS_PATTERN_HZ.length]!;
    const accent = this.pulseStep % 4 === 0 ? 1.25 : 0.82;
    this.pulseStep += 1;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, now);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const peakCutoff = 220 + this.tension * 420;
    filter.frequency.setValueAtTime(peakCutoff, now);
    filter.frequency.exponentialRampToValueAtTime(105, now + 0.16);
    filter.Q.value = 3.2;

    const gain = ctx.createGain();
    const level = (0.042 + this.tension * 0.028) * accent;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(level, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);

    osc.connect(filter);
    sub.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    osc.start(now);
    sub.start(now);
    osc.stop(now + 0.23);
    sub.stop(now + 0.23);
  }

  playHover(row: number, col: number): void {
    const nowMs = performance.now();
    if (nowMs - this.lastHoverAt < 34) return;
    this.lastHoverAt = nowMs;
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const freq = 580 + col * 42 + (9 - row) * 26;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.12, now + 0.028);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.032, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  playPlace(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Low tactile lock thump
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(160, now);
    thump.frequency.exponentialRampToValueAtTime(58, now + 0.11);
    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.18, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    thump.connect(thumpGain);
    thumpGain.connect(out);
    thump.start(now);
    thump.stop(now + 0.13);

    // Crystal latch click
    const chime = ctx.createOscillator();
    chime.type = 'sine';
    chime.frequency.setValueAtTime(784, now);
    chime.frequency.exponentialRampToValueAtTime(1174, now + 0.09);
    const cGain = ctx.createGain();
    cGain.gain.setValueAtTime(0.085, now);
    cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    chime.connect(cGain);
    cGain.connect(out);
    chime.start(now);
    chime.stop(now + 0.15);
  }

  playRotate(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(460, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.085);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  playReject(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    for (const offset of [0, 0.065]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(145, now + offset);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 380;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.08, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.055);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(now + offset);
      osc.stop(now + offset + 0.06);
    }
  }

  playShot(ricochet = false): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = ricochet ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(ricochet ? 1480 : 1120, now);
    osc.frequency.exponentialRampToValueAtTime(195, now + 0.21);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(340, now + 0.21);
    filter.Q.value = 2.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.23);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.25);

    if (ricochet) {
      const ping = ctx.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(880, now);
      ping.frequency.exponentialRampToValueAtTime(1760, now + 0.14);
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(0.09, now);
      pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      ping.connect(pg);
      pg.connect(out);
      ping.start(now);
      ping.stop(now + 0.17);
    }
  }

  playRicochetBounce(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(1920, now + 0.12);

    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 500;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  playHit(combo: number): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Deep sub-bass punch
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(130, now);
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.28);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.38, now);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.31);
    sub.connect(subGain);
    subGain.connect(out);
    sub.start(now);
    sub.stop(now + 0.33);

    // Pentatonic escalating crystalline bell
    const noteHz = PENTATONIC_HZ[Math.min(PENTATONIC_HZ.length - 1, Math.max(0, combo - 1))]!;
    for (const [ratio, amp, decay] of [
      [1, 0.19, 0.42],
      [2, 0.08, 0.24],
      [3.01, 0.04, 0.16],
    ] as const) {
      const bell = ctx.createOscillator();
      bell.type = 'sine';
      bell.frequency.setValueAtTime(noteHz * ratio, now);
      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.0001, now);
      bGain.gain.linearRampToValueAtTime(amp, now + 0.006);
      bGain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      bell.connect(bGain);
      bGain.connect(out);
      bell.start(now);
      bell.stop(now + decay + 0.02);
    }

    // Brief plasma impact crisp burst
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2200, now);
      bp.Q.value = 1.2;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.14, now);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(out);
      noise.start(now);
      noise.stop(now + 0.1);
    }
  }

  playShatter(combo: number): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Dramatic bass drop
    const drop = ctx.createOscillator();
    drop.type = 'sine';
    drop.frequency.setValueAtTime(165, now);
    drop.frequency.exponentialRampToValueAtTime(27, now + 0.62);
    const dropGain = ctx.createGain();
    dropGain.gain.setValueAtTime(0.48, now);
    dropGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.66);
    drop.connect(dropGain);
    dropGain.connect(out);
    drop.start(now);
    drop.stop(now + 0.68);

    // Filtered electric discharge + glass crackle noise
    if (this.noiseBuffer) {
      const crack = ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1900, now);
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.28, now);
      cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
      crack.connect(hp);
      hp.connect(cGain);
      cGain.connect(out);
      crack.start(now);
      crack.stop(now + 0.45);
    }

    // Sparkling crystalline shatter shards
    const baseIdx = Math.min(PENTATONIC_HZ.length - 3, Math.max(0, combo - 1));
    for (let i = 0; i < 6; i += 1) {
      const delay = 0.015 + i * 0.036;
      const shardOsc = ctx.createOscillator();
      shardOsc.type = 'triangle';
      const baseHz = PENTATONIC_HZ[(baseIdx + i) % PENTATONIC_HZ.length]!;
      shardOsc.frequency.setValueAtTime(baseHz * (1.5 + (i % 2) * 0.5), now + delay);
      shardOsc.frequency.exponentialRampToValueAtTime(baseHz * 1.15, now + delay + 0.16);
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.095, now + delay);
      sGain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.19);
      shardOsc.connect(sGain);
      sGain.connect(out);
      shardOsc.start(now + delay);
      shardOsc.stop(now + delay + 0.21);
    }
  }

  playMiss(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    // Hollow sonar plop descending into digital abyss
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(125, now + 0.24);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.15, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.36);

    // Faint distant sonar echo ring
    const echo = ctx.createOscillator();
    echo.type = 'sine';
    echo.frequency.setValueAtTime(220, now + 0.14);
    echo.frequency.exponentialRampToValueAtTime(160, now + 0.42);
    const eGain = ctx.createGain();
    eGain.gain.setValueAtTime(0.045, now + 0.14);
    eGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
    echo.connect(eGain);
    eGain.connect(out);
    echo.start(now + 0.14);
    echo.stop(now + 0.46);
  }

  playEchoScan(count: number): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const sweep = ctx.createOscillator();
    sweep.type = 'sine';
    sweep.frequency.setValueAtTime(420, now);
    sweep.frequency.exponentialRampToValueAtTime(1320, now + 0.28);
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.12, now);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
    sweep.connect(sGain);
    sGain.connect(out);
    sweep.start(now);
    sweep.stop(now + 0.38);

    const pings = count === 0 ? [330] : count === 1 ? [784] : [880, 1174.66];
    pings.forEach((hz, i) => {
      const start = now + 0.24 + i * 0.095;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(hz, start);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.13, start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
      osc.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  }

  playVictory(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;
    const notes = [523.25, 622.25, 783.99, 1046.5];
    notes.forEach((hz, idx) => {
      const start = now + idx * 0.09;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(hz, start);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.16, start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);
      osc.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + 0.68);
    });
  }

  playDefeat(): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;
    const notes = [392.0, 349.23, 311.13, 261.63];
    notes.forEach((hz, idx) => {
      const start = now + idx * 0.12;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(hz, start);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 540;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.11, start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + 0.48);
    });
  }

  dispose(): void {
    if (this.pulseTimer !== null) {
      window.clearTimeout(this.pulseTimer);
      this.pulseTimer = null;
    }
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
  }
}
