import { afterEach, describe, expect, it, vi } from 'vitest';
import { isWebGLAvailable, mountWebGLFallback, renderWebGLFallbackHtml } from '../src/ui/webgl-fallback';

describe('WebGL availability detection and localized fallback UI', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns false when canvas cannot create any WebGL context or throws', () => {
    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: () => null,
      }),
    });
    expect(isWebGLAvailable()).toBe(false);

    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: () => {
          throw new Error('WebGL blocked');
        },
      }),
    });
    expect(isWebGLAvailable()).toBe(false);
  });

  it('returns true and releases the probe context when WebGL2 is available', () => {
    const loseContext = vi.fn();
    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: (kind: string) =>
          kind === 'webgl2'
            ? {
                getExtension: (name: string) => (name === 'WEBGL_lose_context' ? { loseContext } : null),
              }
            : null,
      }),
    });

    expect(isWebGLAvailable()).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('renders localized Ukrainian and English fallback instructions with retry control', () => {
    const ukHtml = renderWebGLFallbackHtml('uk');
    expect(ukHtml).toContain('Для запуску гри потрібен WebGL');
    expect(ukHtml).toContain('Спробувати ще раз');
    expect(ukHtml).toContain('data-action="toggle-locale"');

    const enHtml = renderWebGLFallbackHtml('en');
    expect(enHtml).toContain('WebGL is required to play');
    expect(enHtml).toContain('Try again');
  });

  it('toggles language and detaches listeners cleanly on dispose', () => {
    const clickHandlers: Array<(e: Event) => void> = [];
    let html = '';
    const fakeHud = {
      get innerHTML() {
        return html;
      },
      set innerHTML(val: string) {
        html = val;
      },
      addEventListener: vi.fn((_ev: string, fn: (e: Event) => void) => {
        clickHandlers.push(fn);
      }),
      removeEventListener: vi.fn(),
    } as unknown as HTMLElement;

    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
      },
      location: { reload: vi.fn() },
    });
    vi.stubGlobal('document', { documentElement: { lang: 'uk' } });

    const dispose = mountWebGLFallback(fakeHud);
    expect(html).toContain('Для запуску гри потрібен WebGL');
    expect(clickHandlers).toHaveLength(1);

    // Simulate clicking the UA/EN toggle button
    clickHandlers[0]!({
      target: {
        closest: () => ({ dataset: { action: 'toggle-locale' } }),
      },
    } as unknown as Event);

    expect(html).toContain('WebGL is required to play');
    expect(storage.get('prism-strike:locale')).toBe('en');

    dispose();
    expect(fakeHud.removeEventListener).toHaveBeenCalledTimes(1);
  });
});
