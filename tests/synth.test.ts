import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundEngine, createSilentWavDataUri } from '../src/audio/synth';

class MockAudioParam {
  value = 0;
  setValueAtTime = vi.fn();
  exponentialRampToValueAtTime = vi.fn();
  setTargetAtTime = vi.fn();
}

class MockAudioNode {
  connect = vi.fn();
  disconnect = vi.fn();
}

class MockGainNode extends MockAudioNode {
  gain = new MockAudioParam();
}

class MockOscillatorNode extends MockAudioNode {
  type: OscillatorType = 'sine';
  frequency = new MockAudioParam();
  detune = new MockAudioParam();
  start = vi.fn();
  stop = vi.fn();
}

class MockBufferSourceNode extends MockAudioNode {
  buffer: AudioBuffer | null = null;
  start = vi.fn();
  stop = vi.fn();
}

class MockBiquadFilterNode extends MockAudioNode {
  type: BiquadFilterType = 'lowpass';
  frequency = new MockAudioParam();
  Q = new MockAudioParam();
}

class MockAudioContext {
  state: AudioContextState | 'interrupted' = 'suspended';
  currentTime = 0;
  sampleRate = 48000;
  destination = new MockAudioNode();
  private listeners = new Map<string, Set<() => void>>();

  createdBufferSources: MockBufferSourceNode[] = [];
  createdOscillators: MockOscillatorNode[] = [];
  resumeMock: ReturnType<typeof vi.fn>;

  constructor(private readonly resolveResumeAsync = false) {
    this.resumeMock = vi.fn(() => {
      if (this.resolveResumeAsync) {
        return new Promise<void>((resolve) => {
          queueMicrotask(() => {
            this.state = 'running';
            this.emit('statechange');
            resolve();
          });
        });
      }
      this.state = 'running';
      this.emit('statechange');
      return Promise.resolve();
    });
  }

  resume(): Promise<void> {
    return this.resumeMock();
  }

  close = vi.fn(() => {
    this.state = 'closed';
    return Promise.resolve();
  });

  addEventListener(type: string, fn: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  emit(type: string): void {
    for (const fn of this.listeners.get(type) ?? []) {
      fn();
    }
  }

  createGain(): MockGainNode {
    return new MockGainNode();
  }

  createDynamicsCompressor(): MockAudioNode & {
    threshold: MockAudioParam;
    knee: MockAudioParam;
    ratio: MockAudioParam;
    attack: MockAudioParam;
    release: MockAudioParam;
  } {
    return Object.assign(new MockAudioNode(), {
      threshold: new MockAudioParam(),
      knee: new MockAudioParam(),
      ratio: new MockAudioParam(),
      attack: new MockAudioParam(),
      release: new MockAudioParam(),
    });
  }

  createConvolver(): MockAudioNode & { buffer: AudioBuffer | null } {
    return Object.assign(new MockAudioNode(), { buffer: null });
  }

  createDelay(): MockAudioNode & { delayTime: MockAudioParam } {
    return Object.assign(new MockAudioNode(), { delayTime: new MockAudioParam() });
  }

  createBiquadFilter(): MockBiquadFilterNode {
    return new MockBiquadFilterNode();
  }

  createWaveShaper(): MockAudioNode & { curve: Float32Array | null } {
    return Object.assign(new MockAudioNode(), { curve: null });
  }

  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
    const channelData = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (ch: number) => channelData[ch]!,
    } as unknown as AudioBuffer;
  }

  createBufferSource(): MockBufferSourceNode {
    const node = new MockBufferSourceNode();
    this.createdBufferSources.push(node);
    return node;
  }

  createOscillator(): MockOscillatorNode {
    const node = new MockOscillatorNode();
    this.createdOscillators.push(node);
    return node;
  }
}

describe('SoundEngine mobile iOS Safari & Chrome unlock reliability', () => {
  let lastCtx: MockAudioContext | null = null;
  let audioSession: { type: string } | undefined;
  let createdAudioElements: Array<{
    src: string;
    loop: boolean;
    paused: boolean;
    play: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
    setAttribute: ReturnType<typeof vi.fn>;
  }> = [];

  function setupBrowserEnv(options: {
    userAgent: string;
    platform?: string;
    maxTouchPoints?: number;
    hasAudioSession?: boolean;
    asyncResume?: boolean;
  }): void {
    lastCtx = null;
    createdAudioElements = [];
    audioSession = options.hasAudioSession ? { type: 'auto' } : undefined;

    const storage = new Map<string, string>();
    const AudioContextCtor = vi.fn(() => {
      lastCtx = new MockAudioContext(Boolean(options.asyncResume));
      return lastCtx;
    });

    const mockWindow = {
      AudioContext: AudioContextCtor,
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
      },
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };

    const mockDocument = {
      hidden: false,
      visibilityState: 'visible',
      createElement: vi.fn((tag: string) => {
        if (tag === 'audio') {
          const el = {
            src: '',
            loop: false,
            preload: '',
            paused: true,
            playsInline: false,
            setAttribute: vi.fn(),
            play: vi.fn(function (this: { paused: boolean }) {
              this.paused = false;
              return Promise.resolve();
            }),
            pause: vi.fn(function (this: { paused: boolean }) {
              this.paused = true;
            }),
          };
          createdAudioElements.push(el);
          return el;
        }
        return {};
      }),
    };

    const mockNavigator: Record<string, unknown> = {
      userAgent: options.userAgent,
      platform: options.platform ?? 'iPhone',
      maxTouchPoints: options.maxTouchPoints ?? 5,
    };
    if (audioSession) {
      mockNavigator.audioSession = audioSession;
    }

    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('document', mockDocument);
    vi.stubGlobal('navigator', mockNavigator);
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('produces a valid silent RIFF/WAVE PCM data URI for iOS audio channel priming', () => {
    const uri = createSilentWavDataUri();
    expect(uri.startsWith('data:audio/wav;base64,')).toBe(true);
    const bytes = Buffer.from(uri.slice('data:audio/wav;base64,'.length), 'base64');
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(bytes.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(bytes.subarray(36, 40).toString('ascii')).toBe('data');
    expect(bytes.length).toBeGreaterThan(44);
  });

  it('sets navigator.audioSession.type to playback before creating AudioContext and primes output on iPhone Safari', () => {
    setupBrowserEnv({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      hasAudioSession: true,
    });

    const engine = new SoundEngine();
    engine.unlock();

    expect(audioSession?.type).toBe('playback');
    expect(lastCtx).not.toBeNull();
    expect(lastCtx!.resumeMock).toHaveBeenCalledTimes(1);
    // Synchronous 1-sample silent buffer prime was started on destination
    expect(lastCtx!.createdBufferSources.length).toBe(1);
    expect(lastCtx!.createdBufferSources[0]!.start).toHaveBeenCalledWith(0);
    // On iOS Safari with audioSession, silent audio element is non-looping one-shot nudge
    expect(createdAudioElements.length).toBe(1);
    expect(createdAudioElements[0]!.loop).toBe(false);
    expect(createdAudioElements[0]!.play).toHaveBeenCalledTimes(1);

    engine.dispose();
  });

  it('uses looping silent HTML5 audio fallback on iOS Chrome (CriOS) and pauses it on mute or background', () => {
    setupBrowserEnv({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.6422.80 Mobile/15E148 Safari/604.1',
      hasAudioSession: true,
    });

    const engine = new SoundEngine();
    engine.unlock();

    expect(audioSession?.type).toBe('playback');
    expect(createdAudioElements.length).toBe(1);
    expect(createdAudioElements[0]!.loop).toBe(true);
    expect(createdAudioElements[0]!.play).toHaveBeenCalledTimes(1);

    // Backgrounding pauses the fallback element
    engine.onVisibilityChange(false);
    expect(createdAudioElements[0]!.pause).toHaveBeenCalledTimes(1);

    // Returning to foreground re-asserts playback session and resumes
    engine.onVisibilityChange(true);
    expect(audioSession?.type).toBe('playback');
    expect(createdAudioElements[0]!.play).toHaveBeenCalledTimes(2);

    // Muting pauses fallback and yields audioSession back to ambient
    engine.setMuted(true);
    expect(audioSession?.type).toBe('ambient');
    expect(createdAudioElements[0]!.pause).toHaveBeenCalledTimes(2);

    engine.dispose();
  });

  it('resumes WebKit interrupted AudioContext state and flushes first-tap SFX after async resume', async () => {
    setupBrowserEnv({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 16_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.2 Mobile/15E148 Safari/604.1',
      hasAudioSession: false,
      asyncResume: true,
    });

    const engine = new SoundEngine();
    // Simulate first tap: unlock starts async resume(), and UI click fires synchronously right after
    engine.unlock();
    expect(lastCtx!.state).toBe('suspended');
    engine.playUiClick();
    expect(lastCtx!.createdOscillators.length).toBe(0);

    // Once async resume resolves, queued first-tap click plays immediately
    await Promise.resolve();
    await Promise.resolve();
    expect(lastCtx!.state).toBe('running');
    expect(lastCtx!.createdOscillators.length).toBeGreaterThan(0);

    // Simulate iOS background interruption -> state becomes 'interrupted'
    lastCtx!.state = 'interrupted';
    lastCtx!.emit('statechange');

    // Next unlock must resume even from 'interrupted' (not just 'suspended')
    engine.unlock();
    expect(lastCtx!.resumeMock).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    expect(lastCtx!.state).toBe('running');

    engine.dispose();
  });

  it('does not create fallback HTML5 audio element on desktop browsers', () => {
    setupBrowserEnv({
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      platform: 'MacIntel',
      maxTouchPoints: 0,
      hasAudioSession: false,
    });

    const engine = new SoundEngine();
    engine.unlock();

    expect(createdAudioElements.length).toBe(0);
    expect(lastCtx!.state).toBe('running');
    engine.dispose();
  });
});
