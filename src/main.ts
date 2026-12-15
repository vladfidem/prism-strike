import './styles.css';
import { PrismStrikeApp } from './app';
import { isWebGLAvailable, mountWebGLFallback } from './ui/webgl-fallback';

const stage = document.getElementById('stage');
const popups = document.getElementById('popups');
const hud = document.getElementById('hud');

if (!stage || !popups || !hud) {
  throw new Error('PRISM STRIKE mount containers are missing');
}

function dismissSplash(): void {
  const splash = document.getElementById('splash');
  if (!splash) return;
  requestAnimationFrame(() => {
    splash.classList.add('is-hidden');
    window.setTimeout(() => splash.remove(), 360);
  });
}

let disposeActive: () => void;

if (!isWebGLAvailable()) {
  disposeActive = mountWebGLFallback(hud);
  dismissSplash();
} else {
  try {
    const app = new PrismStrikeApp(stage, popups, hud);
    disposeActive = () => app.dispose();
    dismissSplash();
  } catch (err) {
    console.error('Failed to initialize PRISM STRIKE WebGL renderer:', err);
    stage.replaceChildren();
    disposeActive = mountWebGLFallback(hud);
    dismissSplash();
  }
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => disposeActive());
}
