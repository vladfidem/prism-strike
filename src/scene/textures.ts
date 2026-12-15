import * as THREE from 'three';

export interface TechSurfaceMaps {
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  dispose: () => void;
}

function scheduleFontRedraw(texture: THREE.CanvasTexture, redraw: () => void): void {
  if (typeof document === 'undefined' || !document.fonts?.ready) return;
  if (document.fonts.status === 'loaded') return;
  let disposed = false;
  const onDispose = () => {
    disposed = true;
  };
  texture.addEventListener('dispose', onDispose);
  void document.fonts.ready.then(() => {
    texture.removeEventListener('dispose', onDispose);
    if (disposed) return;
    redraw();
    texture.needsUpdate = true;
  });
}

function drawRulerCanvas(
  canvas: HTMLCanvasElement,
  labels: string[],
  horizontal: boolean,
  colorCss: string,
): void {
  const stepPx = 192;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = '700 66px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(5, 9, 20, 0.92)';
  ctx.fillStyle = colorCss;
  labels.forEach((label, i) => {
    const x = horizontal ? i * stepPx + stepPx / 2 : canvas.width / 2;
    const y = horizontal ? canvas.height / 2 : i * stepPx + stepPx / 2;
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.strokeText(label, x, y);
    ctx.shadowColor = colorCss;
    ctx.shadowBlur = 12;
    ctx.fillText(label, x, y);
  });
}

export function createRulerTexture(
  labels: string[],
  horizontal: boolean,
  colorCss: string,
  anisotropy = 4,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const stepPx = 192;
  canvas.width = horizontal ? stepPx * 10 : 144;
  canvas.height = horizontal ? 128 : stepPx * 10;
  drawRulerCanvas(canvas, labels, horizontal, colorCss);

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = anisotropy;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  scheduleFontRedraw(texture, () => drawRulerCanvas(canvas, labels, horizontal, colorCss));
  return texture;
}

function drawCaptionCanvas(canvas: HTMLCanvasElement, text: string, colorCss: string): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = '800 76px "Exo 2", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 14;
  ctx.strokeStyle = 'rgba(4, 8, 18, 0.96)';
  ctx.fillStyle = colorCss;
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.strokeText(text, canvas.width / 2, canvas.height / 2);
  ctx.shadowColor = colorCss;
  ctx.shadowBlur = 16;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
}

export function createCaptionTexture(text: string, colorCss: string, anisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 180;
  drawCaptionCanvas(canvas, text, colorCss);

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = anisotropy;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  scheduleFontRedraw(texture, () => drawCaptionCanvas(canvas, text, colorCss));
  return texture;
}

function drawScanBadgeCanvas(canvas: HTMLCanvasElement, label: string): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, 512, 512);

  const isZero = label === '0';
  const accent = isZero ? '#65b8d6' : label === '1' ? '#2ef2ff' : '#ffd644';

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.fillStyle = isZero ? 'rgba(11, 24, 42, 0.78)' : 'rgba(16, 26, 48, 0.9)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(92, 40);
  ctx.lineTo(420, 40);
  ctx.lineTo(472, 92);
  ctx.lineTo(472, 420);
  ctx.lineTo(420, 472);
  ctx.lineTo(92, 472);
  ctx.lineTo(40, 420);
  ctx.lineTo(40, 92);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.shadowColor = accent;
  ctx.shadowBlur = 18;
  ctx.font = '700 216px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 268);
}

export function createScanBadgeTexture(label: string, anisotropy = 4): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  drawScanBadgeCanvas(canvas, label);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  scheduleFontRedraw(tex, () => drawScanBadgeCanvas(canvas, label));
  return tex;
}

interface CachedScanBadge {
  texture: THREE.CanvasTexture;
  refs: number;
}

const scanBadgeCache = new Map<string, CachedScanBadge>();
const SCAN_BADGE_LABELS = ['0', '1', '2+'] as const;

/**
 * Ref-counted scan badge texture cache: only 3 labels ('0', '1', '2+') exist,
 * eliminating mid-battle 512x512 canvas draws and GPU mipmap uploads.
 */
export function acquireScanBadgeTexture(label: string, anisotropy = 4): THREE.CanvasTexture {
  const existing = scanBadgeCache.get(label);
  if (existing) {
    existing.refs += 1;
    if (anisotropy > existing.texture.anisotropy) {
      existing.texture.anisotropy = anisotropy;
    }
    return existing.texture;
  }
  const texture = createScanBadgeTexture(label, anisotropy);
  scanBadgeCache.set(label, { texture, refs: 1 });
  return texture;
}

export function releaseScanBadgeTexture(label: string): void {
  const entry = scanBadgeCache.get(label);
  if (!entry) return;
  entry.refs -= 1;
  if (entry.refs <= 0) {
    entry.texture.dispose();
    scanBadgeCache.delete(label);
  }
}

/** Includes prewarmed badges even when neither board has an active scan. */
export function getCachedScanBadgeTextures(): THREE.CanvasTexture[] {
  return Array.from(scanBadgeCache.values(), (entry) => entry.texture);
}

/** Uploads all cached scan badge textures to the GPU (including mipmaps) to avoid first-scan stalls. */
export function reuploadScanBadgeTextures(renderer: THREE.WebGLRenderer): void {
  if (typeof renderer.initTexture !== 'function') return;
  const gl = renderer.getContext();
  if (gl && typeof gl.isContextLost === 'function' && gl.isContextLost()) return;
  for (const entry of scanBadgeCache.values()) {
    renderer.initTexture(entry.texture);
  }
}

/** Pre-creates, pins, and GPU-uploads the 3 standard scan badges for the lifetime of an ArenaScene. */
export function prewarmScanBadgeTextures(anisotropy = 4, renderer?: THREE.WebGLRenderer): () => void {
  const textures: THREE.CanvasTexture[] = [];
  for (const label of SCAN_BADGE_LABELS) {
    textures.push(acquireScanBadgeTexture(label, anisotropy));
  }
  let released = false;

  if (renderer && typeof renderer.initTexture === 'function') {
    const uploadAll = () => {
      if (released) return;
      const gl = renderer.getContext();
      if (gl && typeof gl.isContextLost === 'function' && gl.isContextLost()) return;
      for (const tex of textures) {
        renderer.initTexture(tex);
      }
    };
    uploadAll();
    // Re-upload after web fonts finish loading so crisp JetBrains Mono glyphs are already resident on GPU
    if (typeof document !== 'undefined' && document.fonts?.ready && document.fonts.status !== 'loaded') {
      void document.fonts.ready.then(uploadAll);
    }
  }

  return () => {
    if (released) return;
    released = true;
    for (const label of SCAN_BADGE_LABELS) {
      releaseScanBadgeTexture(label);
    }
  };
}

export function createTechSurfaceMaps(anisotropy = 4): TechSurfaceMaps {
  const size = 256;

  // Roughness map: brushed anodized sheen + crisp machined perimeter groove
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  rCtx.fillStyle = '#5a5a5a';
  rCtx.fillRect(0, 0, size, size);

  // Subtle horizontal brushed streaks
  for (let y = 0; y < size; y += 2) {
    const tone = 72 + Math.floor((Math.sin(y * 0.7) * 0.5 + 0.5) * 24 + ((y * 37) % 19));
    rCtx.fillStyle = `rgb(${tone},${tone},${tone})`;
    rCtx.fillRect(0, y, size, 1);
  }

  // Machined inner frame panel (slightly glossier center, rougher bevels)
  rCtx.strokeStyle = '#929292';
  rCtx.lineWidth = 6;
  rCtx.strokeRect(20, 20, size - 40, size - 40);
  rCtx.strokeStyle = '#3c3c3c';
  rCtx.lineWidth = 2;
  rCtx.strokeRect(30, 30, size - 60, size - 60);

  // Bump map: recessed precision panel lines and corner micro-notches
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 3) {
    const shade = 122 + ((y * 29) % 14);
    bCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    bCtx.fillRect(0, y, size, 1);
  }

  bCtx.strokeStyle = '#404040';
  bCtx.lineWidth = 5;
  bCtx.strokeRect(22, 22, size - 44, size - 44);
  bCtx.strokeStyle = '#b4b4b4';
  bCtx.lineWidth = 2;
  bCtx.strokeRect(28, 28, size - 56, size - 56);

  // Subtle diagonal micro-grid accent inside tile face
  bCtx.strokeStyle = 'rgba(255,255,255,0.06)';
  bCtx.lineWidth = 1;
  for (let offset = -size; offset < size * 2; offset += 24) {
    bCtx.beginPath();
    bCtx.moveTo(offset, 0);
    bCtx.lineTo(offset + size, size);
    bCtx.stroke();
  }

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = anisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = anisotropy;

  return {
    roughnessMap,
    bumpMap,
    dispose() {
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}

export function createSoftParticleTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.28, 'rgba(220, 245, 255, 0.85)');
  grad.addColorStop(0.6, 'rgba(130, 210, 255, 0.24)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createContactGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
  grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.26)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
