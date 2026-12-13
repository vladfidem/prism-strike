// Pure procedural Web Audio API sound engine (zero external audio files)
// Features procedural stereo convolution reverb, feedback sonar delay bus,
// tanh waveshaper distortion, inharmonic crystal bells, and a sample-accurate lookahead synthwave sequencer.

const PENTA_OFFSETS = [0, 2, 4, 7, 9];
const STORAGE_KEY = 'prism-strike:muted';
const PENDING_CUE_TTL_MS = 350;
const MAX_PENDING_CUES = 4;

interface NavigatorAudioSession {
  type: 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record';
}

let cachedSilentWavUri: string | null = null;

/** Generates a tiny, spec-compliant 50ms 8kHz mono 8-bit silent PCM WAV data URI for iOS audio-channel unlocking. */
export function createSilentWavDataUri(): string {
  if (cachedSilentWavUri) return cachedSilentWavUri;
  const sampleRate = 8000;
  const numSamples = 400; // 50ms
  const bytes = new Uint8Array(44 + numSamples);
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      bytes[offset + i] = str.charCodeAt(i);
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // byte rate
  view.setUint16(32, 1, true); // block align
  view.setUint16(34, 8, true); // 8-bit unsigned PCM
  writeAscii(36, 'data');
  view.setUint32(40, numSamples, true);
  bytes.fill(0x80, 44); // unsigned 8-bit silence midpoint

  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  cachedSilentWavUri = `data:audio/wav;base64,${btoa(binary)}`;
  return cachedSilentWavUri;
}

function getAudioSession(): NavigatorAudioSession | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { audioSession?: NavigatorAudioSession };
  return nav.audioSession ?? null;
}

function isAppleMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

function isIosThirdPartyBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(navigator.userAgent || '');
}

function midiToHz(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12);
}

interface OscParams {
  type?: OscillatorType;
  f: number;
  f2?: number;
  glide?: number;
  t?: number;
  gain?: number;
  attack?: number;
  decay?: number;
  dest?: AudioNode;
  send?: number;
  detune?: number;
}

interface NoiseParams {
  t?: number;
  dur?: number;
  type?: BiquadFilterType;
  f?: number;
  f2?: number;
  Q?: number;
  gain?: number;
  attack?: number;
  dest?: AudioNode;
  send?: number;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfx: GainNode | null = null;
  private music: GainNode | null = null;
  private reverb: GainNode | null = null;
  private sonar: GainNode | null = null;
  private dist: WaveShaperNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted: boolean;
  private pulseActive = false;
  private tension = 0;
  private musicLevel = 0.8;
  private pulseStep = 0;
  private nextStepTime = 0;
  private schedulerTimer: number | null = null;
  private lastHoverAt = 0;

  private primed = false;
  private unlockInFlight = false;
  private hasUnlockedOnce = false;
  private pendingCues: Array<{ fn: () => void; at: number }> = [];
  private fallbackAudio: HTMLAudioElement | null = null;
  private fallbackLoop = false;
  private fallbackOneShotPlayed = false;
  private handleStateChangeBound: (() => void) | null = null;

  constructor() {
    this.muted = this.readMutedPref();
  }

  private setAudioSessionType(type: 'playback' | 'ambient'): void {
    const session = getAudioSession();
    if (!session) return;
    try {
      session.type = type;
    } catch {
      // Ignore if browser rejects session type changes outside user gesture
    }
  }

  private ensureFallbackAudio(): HTMLAudioElement | null {
    if (typeof document === 'undefined' || !isAppleMobile()) return null;
    if (this.fallbackAudio) return this.fallbackAudio;
    try {
      const el = document.createElement('audio');
      el.src = createSilentWavDataUri();
      el.preload = 'auto';
      // iOS Chrome / third-party WKWebView browsers and iOS < 16.4 (no audioSession) need a looping silent media channel
      // to bypass the hardware Ring/Silent switch. Modern iOS Safari uses navigator.audioSession + a one-shot nudge.
      this.fallbackLoop = getAudioSession() === null || isIosThirdPartyBrowser();
      el.loop = this.fallbackLoop;
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');
      el.setAttribute('x-webkit-airplay', 'deny');
      this.fallbackAudio = el;
      return el;
    } catch {
      return null;
    }
  }

  private triggerFallbackAudio(fromGesture: boolean): void {
    if (this.muted) {
      this.fallbackAudio?.pause();
      return;
    }
    if (!isAppleMobile()) return;
    const el = this.ensureFallbackAudio();
    if (!el) return;
    if (this.fallbackLoop) {
      if (el.paused) {
        void el.play()?.catch(() => undefined);
      }
      return;
    }
    if (fromGesture && !this.fallbackOneShotPlayed) {
      this.fallbackOneShotPlayed = true;
      void el.play()?.catch(() => {
        this.fallbackOneShotPlayed = false;
      });
    }
  }

  private primeWebAudio(ctx: AudioContext): void {
    try {
      const buf = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore if context is closing
    }
  }

  private flushPendingCues(): void {
    if (this.pendingCues.length === 0) return;
    const now = Date.now();
    const cues = this.pendingCues;
    this.pendingCues = [];
    if (!this.isReady()) return;
    for (const cue of cues) {
      if (now - cue.at <= PENDING_CUE_TTL_MS) {
        cue.fn();
      }
    }
  }

  private onContextStateChange(): void {
    if (!this.ctx) return;
    if (this.ctx.state === 'running') {
      this.primed = true;
      this.unlockInFlight = false;
      this.flushPendingCues();
      if (this.pulseActive && this.schedulerTimer === null) {
        this.startScheduler();
      }
    } else {
      this.primed = false;
    }
  }

  onVisibilityChange(visible: boolean): void {
    if (!visible) {
      this.fallbackAudio?.pause();
      return;
    }
    if (this.muted) return;
    // Re-assert playback audioSession on iOS after returning from background/app switcher
    this.setAudioSessionType('playback');
    if (this.ctx && (this.ctx.state as string) !== 'running' && this.ctx.state !== 'closed') {
      void this.ctx
        .resume()
        .then(() => this.onContextStateChange())
        .catch(() => undefined);
    }
    if (this.hasUnlockedOnce && this.fallbackLoop) {
      this.triggerFallbackAudio(false);
    }
  }

  private readMutedPref(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(next: boolean): void {
    this.muted = next;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors in private browsing
      }
    }
    if (next) {
      this.pendingCues = [];
      this.fallbackAudio?.pause();
      this.setAudioSessionType('ambient');
    } else {
      this.setAudioSessionType('playback');
    }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(next ? 0 : 0.82, this.ctx.currentTime, 0.04);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
      this.playUiClick();
    }
    return this.muted;
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    this.hasUnlockedOnce = true;

    // Must configure iOS audioSession BEFORE constructing or resuming AudioContext inside the user gesture
    if (!this.muted) {
      this.setAudioSessionType('playback');
    }
    this.triggerFallbackAudio(true);

    if (!this.ctx) {
      this.initGraph();
    }
    if (!this.ctx) return;

    const state = this.ctx.state as string;
    if (!this.primed || state !== 'running') {
      this.primeWebAudio(this.ctx);
    }

    // Handle both standard 'suspended' and iOS WebKit's non-standard 'interrupted' state
    if (state !== 'running' && state !== 'closed') {
      this.unlockInFlight = true;
      void this.ctx
        .resume()
        .then(() => {
          this.unlockInFlight = false;
          this.onContextStateChange();
        })
        .catch(() => {
          this.unlockInFlight = false;
        });
    } else if (state === 'running') {
      this.primed = true;
      this.unlockInFlight = false;
      this.flushPendingCues();
    }

    if (this.pulseActive && this.schedulerTimer === null && this.ctx.state === 'running') {
      this.startScheduler();
    }
  }

  private initGraph(): void {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;

    const ctx = new AudioCtor();
    this.ctx = ctx;
    this.handleStateChangeBound = () => this.onContextStateChange();
    ctx.addEventListener?.('statechange', this.handleStateChangeBound);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.82;
    this.master.connect(comp);
    comp.connect(ctx.destination);

    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);

    this.music = ctx.createGain();
    this.music.gain.value = 0.28 * this.musicLevel;
    this.music.connect(this.master);

    // Procedural stereo arena convolution reverb (2.4s exponential impulse response)
    const conv = ctx.createConvolver();
    const irLen = Math.floor(ctx.sampleRate * 2.4);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch += 1) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i += 1) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 2.6);
      }
    }
    conv.buffer = ir;
    this.reverb = ctx.createGain();
    this.reverb.gain.value = 0.32;
    this.reverb.connect(conv);
    conv.connect(this.master);

    // Filtered feedback delay bus for sonar miss echoes
    const echo = ctx.createDelay(1);
    echo.delayTime.value = 0.21;
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1300;
    echo.connect(lp);
    lp.connect(fb);
    fb.connect(echo);
    lp.connect(this.master);

    this.sonar = ctx.createGain();
    this.sonar.connect(this.sfx);
    const echoSend = ctx.createGain();
    echoSend.gain.value = 0.55;
    this.sonar.connect(echoSend);
    echoSend.connect(echo);

    // Soft-clipping tanh waveshaper for visceral shatter bass & electric crackle
    this.dist = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i += 1) {
      const x = (i / 1023) * 2 - 1;
      curve[i] = Math.tanh(x * 3.2);
    }
    this.dist.curve = curve;
    this.dist.connect(this.sfx);

    // Shared 2-second white noise buffer
    const noiseLen = Math.floor(ctx.sampleRate * 2);
    const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < noiseLen; i += 1) {
      nd[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = noiseBuf;
  }

  private isReady(): boolean {
    return !this.muted && this.ctx !== null && this.sfx !== null && this.ctx.state === 'running';
  }

  /** Executes a sound cue immediately if running, or queues it briefly while an iOS unlock resume() resolves. */
  private runWhenReady(fn: () => void): void {
    if (this.muted || !this.ctx || !this.sfx) return;
    if (this.ctx.state === 'running') {
      fn();
      return;
    }
    if (this.unlockInFlight) {
      if (this.pendingCues.length >= MAX_PENDING_CUES) {
        this.pendingCues.shift();
      }
      this.pendingCues.push({ fn, at: Date.now() });
    }
  }

  private applyEnv(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private osc(p: OscParams): void {
    if (!this.ctx || !this.sfx) return;
    const ctx = this.ctx;
    const t = p.t ?? ctx.currentTime;
    const attack = p.attack ?? 0.005;
    const decay = p.decay ?? 0.2;
    const o = ctx.createOscillator();
    o.type = p.type ?? 'sine';
    o.frequency.setValueAtTime(p.f, t);
    if (p.f2 !== undefined) {
      o.frequency.exponentialRampToValueAtTime(Math.max(1, p.f2), t + (p.glide ?? attack + decay));
    }
    if (p.detune) o.detune.value = p.detune;

    const g = ctx.createGain();
    this.applyEnv(g, t, p.gain ?? 0.2, attack, decay);
    o.connect(g);
    g.connect(p.dest ?? this.sfx);

    if (p.send && this.reverb) {
      const s = ctx.createGain();
      s.gain.value = p.send;
      g.connect(s);
      s.connect(this.reverb);
    }

    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }

  private noise(p: NoiseParams): void {
    if (!this.ctx || !this.sfx || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const t = p.t ?? ctx.currentTime;
    const dur = p.dur ?? 0.2;
    const attack = p.attack ?? 0.003;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filt = ctx.createBiquadFilter();
    filt.type = p.type ?? 'bandpass';
    filt.frequency.setValueAtTime(p.f ?? 1000, t);
    if (p.f2 !== undefined) {
      filt.frequency.exponentialRampToValueAtTime(Math.max(20, p.f2), t + dur);
    }
    filt.Q.value = p.Q ?? 1;

    const g = ctx.createGain();
    this.applyEnv(g, t, p.gain ?? 0.2, attack, dur);

    src.connect(filt);
    filt.connect(g);
    g.connect(p.dest ?? this.sfx);

    if (p.send && this.reverb) {
      const s = ctx.createGain();
      s.gain.value = p.send;
      g.connect(s);
      s.connect(this.reverb);
    }

    const maxOffset = Math.max(0.05, this.noiseBuffer.duration - dur - 0.08);
    src.start(t, Math.random() * maxOffset);
    src.stop(t + attack + dur + 0.05);
  }

  /** Crystalline inharmonic bell with spatial reverb tail. */
  private bell(midiNote: number, t: number, gain = 0.16): void {
    const f = midiToHz(midiNote);
    const partials: ReadonlyArray<readonly [number, number, number]> = [
      [1, 1, 1.45],
      [2.76, 0.45, 0.88],
      [5.4, 0.22, 0.48],
      [8.93, 0.1, 0.28],
    ];
    for (const [ratio, amp, decay] of partials) {
      this.osc({ type: 'sine', f: f * ratio, t, gain: gain * amp, attack: 0.002, decay, send: 0.6 });
    }
  }

  /* ---------------- Adaptive Synthwave Lookahead Sequencer ---------------- */

  setMusicLevel(level: number): void {
    this.musicLevel = Math.max(0, Math.min(1, level));
    if (this.music && this.ctx) {
      this.music.gain.setTargetAtTime(0.28 * this.musicLevel, this.ctx.currentTime, 0.35);
    }
  }

  setPulseState(active: boolean, tension: number): void {
    this.pulseActive = active;
    this.tension = Math.max(0, Math.min(1, tension));
    if (!active) {
      if (this.schedulerTimer !== null) {
        window.clearInterval(this.schedulerTimer);
        this.schedulerTimer = null;
      }
      return;
    }
    if (this.schedulerTimer === null && this.ctx?.state === 'running') {
      this.startScheduler();
    }
  }

  private startScheduler(): void {
    if (!this.ctx || this.schedulerTimer !== null) return;
    this.nextStepTime = this.ctx.currentTime + 0.08;
    this.schedulerTimer = window.setInterval(() => {
      this.scheduleLookahead();
    }, 25);
  }

  private scheduleLookahead(): void {
    if (!this.pulseActive || !this.isReady() || !this.ctx || !this.music) return;
    const ctx = this.ctx;
    if (this.nextStepTime < ctx.currentTime - 0.2) {
      this.nextStepTime = ctx.currentTime + 0.05;
    }
    while (this.nextStepTime < ctx.currentTime + 0.12) {
      const bpm = 92 + this.tension * 52;
      const stepDur = 60 / bpm / 2;
      this.playSequencerStep(this.pulseStep, this.nextStepTime, stepDur);
      this.nextStepTime += stepDur;
      this.pulseStep = (this.pulseStep + 1) % 32;
    }
  }

  private playSequencerStep(step: number, t: number, dur: number): void {
    if (!this.ctx || !this.music) return;
    const ctx = this.ctx;
    const dest = this.music;

    // 4-bar minor synthwave progression: A1 -> F1 -> C2 -> G1
    const roots = [33, 29, 36, 31] as const;
    const pattern = [0, 0, 12, 0, 0, 12, 7, 12] as const;
    const root = roots[Math.floor(step / 8) % 4]!;
    const note = root + pattern[step % 8]!;
    const freq = midiToHz(note);

    // Detuned sawtooth + square resonant bass
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = 5.6;
    const peakCutoff = 680 + this.tension * 1750;
    filt.frequency.setValueAtTime(peakCutoff, t);
    filt.frequency.exponentialRampToValueAtTime(140, t + dur * 0.9);

    const g = ctx.createGain();
    this.applyEnv(g, t, 0.22, 0.004, dur * 0.9);
    for (const [type, detune] of [
      ['sawtooth', -7],
      ['square', 7],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      o.detune.value = detune;
      o.connect(filt);
      o.start(t);
      o.stop(t + dur + 0.02);
    }
    filt.connect(g);
    g.connect(dest);

    // Four-on-the-floor kick
    if (step % 4 === 0) {
      this.osc({ type: 'sine', f: 105, f2: 38, glide: 0.16, t, gain: 0.52, attack: 0.002, decay: 0.2, dest });
    }
    // Crisp offbeat hi-hat
    if (step % 2 === 1) {
      this.noise({ t, dur: 0.03 + this.tension * 0.02, type: 'highpass', f: 7500, gain: 0.048 + this.tension * 0.055, dest });
    }
    // Backbeat snare shimmer
    if (step % 8 === 4) {
      this.noise({ t, dur: 0.12, type: 'bandpass', f: 1850, Q: 0.85, gain: 0.075, dest });
    }
    // High-tension crystal arpeggio when match enters endgame
    if (this.tension > 0.45 && step % 4 === 2) {
      const arpNote = root + 48 + PENTA_OFFSETS[Math.floor(step / 4) % 5]!;
      this.osc({ type: 'triangle', f: midiToHz(arpNote), t, gain: 0.042, attack: 0.002, decay: 0.13, dest, send: 0.42 });
    }
  }

  /* ---------------- Gameplay & UI Sound Effects ---------------- */

  playHover(row: number, col: number): void {
    const nowMs = performance.now();
    if (nowMs - this.lastHoverAt < 28) return;
    this.lastHoverAt = nowMs;
    if (!this.isReady()) return;

    const note = 79 + PENTA_OFFSETS[col % 5]! + 12 * Math.floor(col / 5);
    const freq = midiToHz(note) * (1 + (9 - row) * 0.012);
    this.osc({ type: 'sine', f: freq, f2: freq * 1.04, gain: 0.042, attack: 0.002, decay: 0.048 });
    this.osc({ type: 'triangle', f: freq * 2, gain: 0.014, attack: 0.001, decay: 0.022 });
  }

  playUiHover(): void {
    if (!this.isReady()) return;
    this.osc({ type: 'sine', f: 1880, f2: 2100, gain: 0.024, attack: 0.002, decay: 0.028 });
  }

  playUiClick(): void {
    this.runWhenReady(() => {
      this.osc({ type: 'triangle', f: 880, f2: 1320, gain: 0.068, attack: 0.002, decay: 0.078, send: 0.3 });
    });
  }

  playPick(): void {
    this.runWhenReady(() => {
      this.osc({ type: 'sine', f: 520, f2: 880, gain: 0.08, attack: 0.003, decay: 0.07 });
    });
  }

  playPlace(): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.osc({ type: 'sine', f: 170, f2: 55, glide: 0.14, t, gain: 0.38, attack: 0.002, decay: 0.16 });
      this.noise({ t, dur: 0.04, type: 'bandpass', f: 2600, Q: 3, gain: 0.14 });
      this.bell(91, t + 0.01, 0.055);
    });
  }

  playRotate(): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.noise({ t, dur: 0.17, type: 'bandpass', f: 700, f2: 3400, Q: 4, gain: 0.13 });
      this.osc({ type: 'sine', f: 660, f2: 1320, glide: 0.12, t, gain: 0.06, attack: 0.004, decay: 0.12, send: 0.4 });
    });
  }

  playReject(): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.osc({ type: 'square', f: 142, t, gain: 0.07, attack: 0.002, decay: 0.07 });
      this.osc({ type: 'square', f: 118, t: t + 0.085, gain: 0.07, attack: 0.002, decay: 0.1 });
    });
  }

  playRandomize(): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      [0, 4, 7, 12, 16, 19].forEach((offset, k) => {
        this.osc({
          type: 'triangle',
          f: midiToHz(72 + offset),
          t: t + k * 0.038,
          gain: 0.072,
          attack: 0.002,
          decay: 0.15,
          send: 0.42,
        });
      });
    });
  }

  playConfirm(): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      [0, 7, 12].forEach((offset, k) => {
        this.osc({
          type: 'sawtooth',
          f: midiToHz(64 + offset),
          t: t + k * 0.065,
          gain: 0.055,
          attack: 0.004,
          decay: 0.24,
          send: 0.42,
        });
      });
    });
  }

  playTurn(): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.osc({ type: 'sine', f: midiToHz(76), t, gain: 0.08, attack: 0.01, decay: 0.2, send: 0.5 });
      this.osc({ type: 'sine', f: midiToHz(83), t: t + 0.1, gain: 0.08, attack: 0.01, decay: 0.3, send: 0.5 });
    });
  }

  playCharged(): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      [0, 3, 7, 10, 12, 15].forEach((offset, k) => {
        this.osc({
          type: 'sawtooth',
          f: midiToHz(69 + offset),
          t: t + k * 0.048,
          gain: 0.052,
          attack: 0.004,
          decay: 0.28,
          send: 0.5,
        });
      });
      this.noise({ t, dur: 0.48, type: 'bandpass', f: 800, f2: 8800, Q: 3, gain: 0.095, attack: 0.28 });
    });
  }

  playBattleStart(): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.noise({ t, dur: 0.72, type: 'bandpass', f: 320, f2: 5600, Q: 2, gain: 0.18, attack: 0.45 });
      this.osc({ type: 'sine', f: 112, f2: 32, glide: 0.7, t: t + 0.65, gain: 0.72, attack: 0.003, decay: 0.72 });
      this.bell(81, t + 0.66, 0.12);
    });
  }

  playShot(ricochet = false): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.osc({
        type: 'sawtooth',
        f: ricochet ? 2800 : 2400,
        f2: 140,
        glide: 0.3,
        t,
        gain: 0.13,
        attack: 0.004,
        decay: 0.3,
      });
      this.osc({
        type: 'square',
        f: ricochet ? 1400 : 1200,
        f2: 90,
        glide: 0.24,
        t,
        gain: 0.055,
        attack: 0.003,
        decay: 0.24,
        detune: 12,
      });
      this.noise({ t, dur: 0.22, type: 'highpass', f: 6000, f2: 1500, gain: 0.068 });
    });
  }

  playRicochetBounce(): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.osc({ type: 'sawtooth', f: 1800, f2: 3600, glide: 0.08, t, gain: 0.08, attack: 0.002, decay: 0.12 });
      this.osc({ type: 'sine', f: 3200, f2: 1400, glide: 0.2, t: t + 0.05, gain: 0.1, attack: 0.002, decay: 0.22, send: 0.5 });
    });
  }

  playHit(combo: number): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;

      // Deep sub-bass punch + crisp attack transient
      this.osc({ type: 'sine', f: 130, f2: 34, glide: 0.42, t, gain: 0.88, attack: 0.003, decay: 0.48 });
      this.osc({ type: 'triangle', f: 260, f2: 60, glide: 0.12, t, gain: 0.24, attack: 0.002, decay: 0.12 });
      this.noise({ t, dur: 0.05, type: 'lowpass', f: 5000, gain: 0.32 });

      // Pentatonic escalating crystalline bell + harmonized 5th on chains
      const c = Math.max(0, combo - 1);
      const note = Math.min(108, 84 + PENTA_OFFSETS[c % 5]! + 12 * Math.floor(c / 5));
      this.bell(note, t + 0.02, 0.17);
      if (combo > 1) {
        this.bell(Math.min(112, note + 7), t + 0.085, 0.075);
      }
    });
  }

  playShatter(combo: number): void {
    this.runWhenReady(() => {
      if (!this.ctx || !this.dist) return;
      const ctx = this.ctx;
      const t = ctx.currentTime;

      // Sweeping plasma blast noise
      this.noise({ t, dur: 0.58, type: 'bandpass', f: 2600, f2: 180, Q: 1.6, gain: 0.52, send: 0.32 });

      // Random-stepped distorted electric discharge crackle
      const crack = ctx.createOscillator();
      crack.type = 'square';
      for (let k = 0; k < 28; k += 1) {
        crack.frequency.setValueAtTime(42 + Math.random() * 380, t + k * 0.016);
      }
      const crackGain = ctx.createGain();
      this.applyEnv(crackGain, t, 0.22, 0.003, 0.48);
      crack.connect(crackGain);
      crackGain.connect(this.dist);
      crack.start(t);
      crack.stop(t + 0.54);

      // Sparkling shattered crystal glass shards into reverb
      for (let k = 0; k < 12; k += 1) {
        const st = t + 0.025 + Math.random() * 0.16;
        this.osc({
          type: 'sine',
          f: 2400 + Math.random() * 5400,
          t: st,
          gain: 0.048 + Math.random() * 0.04,
          attack: 0.001,
          decay: 0.15 + Math.random() * 0.42,
          send: 0.7,
        });
      }
      this.noise({ t: t + 0.02, dur: 0.3, type: 'highpass', f: 5200, gain: 0.24, send: 0.42 });

      // Massive saturated sub-bass drop
      const bass = ctx.createOscillator();
      bass.type = 'sine';
      bass.frequency.setValueAtTime(190, t);
      bass.frequency.exponentialRampToValueAtTime(26, t + 1.05);
      const bassGain = ctx.createGain();
      this.applyEnv(bassGain, t, 0.72, 0.005, 1.1);
      bass.connect(bassGain);
      bassGain.connect(this.dist);
      bass.start(t);
      bass.stop(t + 1.15);

      // High combo victory shimmer bell
      if (combo >= 2) {
        this.bell(Math.min(110, 88 + PENTA_OFFSETS[(combo - 1) % 5]!), t + 0.06, 0.11);
      }
    });
  }

  playMiss(): void {
    this.runWhenReady(() => {
      if (!this.ctx || !this.sonar) return;
      const t = this.ctx.currentTime;
      // Hollow sonar plop routed through real feedback delay bus
      this.osc({ type: 'sine', f: 540, f2: 150, glide: 0.24, t, gain: 0.3, attack: 0.004, decay: 0.3, dest: this.sonar });
      this.osc({ type: 'sine', f: 1080, f2: 300, glide: 0.2, t, gain: 0.05, attack: 0.002, decay: 0.2, dest: this.sonar });
      this.noise({ t, dur: 0.28, type: 'lowpass', f: 700, f2: 120, gain: 0.2 });
    });
  }

  playEchoScan(count: number): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      this.osc({ type: 'sine', f: 300, f2: 2500, t, gain: 0.19, attack: 0.01, decay: 0.42, send: 0.5 });
      this.osc({ type: 'triangle', f: 600, f2: 5000, t: t + 0.05, gain: 0.065, attack: 0.01, decay: 0.34 });

      const pings = Math.max(1, Math.min(3, count + 1));
      for (let k = 0; k < pings; k += 1) {
        this.osc({
          type: 'triangle',
          f: midiToHz(88 + k * 5 + (count > 0 ? 0 : -12)),
          t: t + 0.22 + k * 0.13,
          gain: 0.12,
          attack: 0.003,
          decay: 0.38,
          send: 0.68,
        });
      }
    });
  }

  playVictory(): void {
    this.runWhenReady(() => {
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      [0, 4, 7, 12, 16, 19, 24].forEach((offset, k) => {
        this.bell(72 + offset, t + k * 0.09, 0.12);
      });
      this.osc({ type: 'sawtooth', f: midiToHz(48), t, gain: 0.11, attack: 0.05, decay: 1.4, send: 0.5 });
    });
  }

  playDefeat(): void {
    this.runWhenReady(() => {
      if (!this.ctx || !this.sfx) return;
      const ctx = this.ctx;
      const t = ctx.currentTime;
      const notes = [392.0, 349.23, 311.13, 261.63];
      notes.forEach((hz, idx) => {
        const start = t + idx * 0.13;
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(hz, start);
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 540;
        const g = ctx.createGain();
        this.applyEnv(g, start, 0.11, 0.006, 0.48);
        o.connect(filter);
        filter.connect(g);
        g.connect(this.sfx!);
        if (this.reverb) {
          const s = ctx.createGain();
          s.gain.value = 0.45;
          g.connect(s);
          s.connect(this.reverb);
        }
        o.start(start);
        o.stop(start + 0.54);
      });
    });
  }

  dispose(): void {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.pendingCues = [];
    if (this.fallbackAudio) {
      this.fallbackAudio.pause();
      this.fallbackAudio.src = '';
      this.fallbackAudio = null;
    }
    if (this.ctx && this.handleStateChangeBound) {
      this.ctx.removeEventListener?.('statechange', this.handleStateChangeBound);
    }
    this.handleStateChangeBound = null;
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
    this.sfx = null;
    this.music = null;
    this.reverb = null;
    this.sonar = null;
    this.dist = null;
    this.primed = false;
    this.unlockInFlight = false;
  }
}
