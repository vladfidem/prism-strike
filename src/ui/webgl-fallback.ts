import { DICTIONARIES, detectInitialLocale, saveLocale, type Locale } from '../i18n';
import { escapeHtml } from './hud-templates';

interface LoseContextExt {
  loseContext?: () => void;
}

interface ContextLike {
  getExtension?: (name: string) => unknown;
}

/**
 * Probes whether the current browser can create a WebGL2 or WebGL1 context.
 * Immediately releases the probe context so it does not consume a GPU slot.
 */
export function isWebGLAvailable(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const ctx = (canvas.getContext('webgl2') ??
      canvas.getContext('webgl') ??
      canvas.getContext('experimental-webgl')) as ContextLike | null;
    if (!ctx) return false;
    const loseExt = ctx.getExtension?.('WEBGL_lose_context') as LoseContextExt | null | undefined;
    loseExt?.loseContext?.();
    return true;
  } catch {
    return false;
  }
}

export function renderWebGLFallbackHtml(locale: Locale): string {
  const t = DICTIONARIES[locale];
  const hintsHtml = t.webglHints.map((hint) => `<li>${escapeHtml(hint)}</li>`).join('');
  return `
    <header class="top-bar top-bar--lobby">
      <div class="utility-bar hud-interactive">
        <div class="utility-actions">
          <button
            type="button"
            class="icon-btn lang-pill"
            data-action="toggle-locale"
            aria-label="${escapeHtml(t.localeToggleAria)}"
            title="${escapeHtml(t.localeToggleAria)}"
          >
            <span class="lang-pill__item ${locale === 'uk' ? 'is-active' : ''}">UA</span>
            <span class="lang-pill__sep" aria-hidden="true">/</span>
            <span class="lang-pill__item ${locale === 'en' ? 'is-active' : ''}">EN</span>
          </button>
        </div>
      </div>
    </header>
    <main class="webgl-fallback-wrap hud-interactive" role="alert">
      <section class="webgl-fallback-card">
        <div class="webgl-fallback-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <polygon points="12 2.5 22 20 2 20" />
            <line x1="12" y1="9" x2="12" y2="14" />
            <circle cx="12" cy="17.2" r="0.9" fill="currentColor" stroke="none" />
          </svg>
        </div>
        <div class="webgl-fallback-brand">PRISM STRIKE</div>
        <h2>${escapeHtml(t.webglTitle)}</h2>
        <p class="webgl-fallback-summary">${escapeHtml(t.webglSummary)}</p>
        <div class="webgl-fallback-hints">
          <h3>${escapeHtml(t.webglHintsTitle)}</h3>
          <ul>${hintsHtml}</ul>
        </div>
        <div class="card-actions">
          <button type="button" class="btn btn--primary" data-action="reload-page">
            ${escapeHtml(t.webglRetryAction)}
          </button>
        </div>
      </section>
    </main>
    <div></div>
  `;
}

export function mountWebGLFallback(hudEl: HTMLElement): () => void {
  let locale: Locale = detectInitialLocale();

  const render = () => {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = locale;
    }
    hudEl.innerHTML = renderWebGLFallbackHtml(locale);
  };

  const onClick = (e: Event) => {
    const target = e.target;
    if (!target || typeof (target as Element).closest !== 'function') return;
    const btn = (target as Element).closest<HTMLElement>('[data-action]');
    const action = btn?.dataset.action;
    if (action === 'toggle-locale') {
      locale = locale === 'uk' ? 'en' : 'uk';
      saveLocale(locale);
      render();
    } else if (action === 'reload-page') {
      window.location.reload();
    }
  };

  hudEl.addEventListener('click', onClick);
  render();

  return () => {
    hudEl.removeEventListener('click', onClick);
  };
}
