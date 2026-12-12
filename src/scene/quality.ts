export type QualityPreset = 'auto' | 'high' | 'medium';

export interface ResolvedQualityProfile {
  preset: QualityPreset;
  effectiveTier: 'high' | 'medium';
  pixelRatioCap: number;
  msaaSamples: number;
  bloomEnabled: boolean;
  bloomScale: number;
  fxaaEnabled: boolean;
  starCount: number;
  maxShards: number;
  envResolution: number;
  maxAnisotropy: number;
}

const STORAGE_KEY = 'prism-strike:quality';

export function detectMobileOrSafari(): { isIos: boolean; isSafari: boolean; isMobile: boolean } {
  if (typeof navigator === 'undefined') {
    return { isIos: false, isSafari: false, isMobile: false };
  }
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1);
  const isSafari = /^((?!chrome|android|crios|fxios).)*safari/i.test(ua);
  const isMobile = isIos || /Android|Mobile|Mobi/i.test(ua);
  return { isIos, isSafari, isMobile };
}

export function loadQualityPreset(): QualityPreset {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'auto' || raw === 'high' || raw === 'medium') {
      return raw;
    }
  } catch {
    // Ignore storage access errors in private browsing
  }
  return 'auto';
}

export function saveQualityPreset(preset: QualityPreset): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, preset);
  } catch {
    // Ignore storage access errors
  }
}

export function nextQualityPreset(current: QualityPreset): QualityPreset {
  if (current === 'auto') return 'high';
  if (current === 'high') return 'medium';
  return 'auto';
}

export function resolveQualityProfile(preset: QualityPreset): ResolvedQualityProfile {
  const { isIos, isSafari, isMobile } = detectMobileOrSafari();

  if (preset === 'medium') {
    return {
      preset,
      effectiveTier: 'medium',
      pixelRatioCap: isMobile ? 1.35 : 1.5,
      msaaSamples: 2,
      bloomEnabled: true,
      bloomScale: 0.5,
      fxaaEnabled: true,
      starCount: 110,
      maxShards: 32,
      envResolution: 128,
      maxAnisotropy: 4,
    };
  }

  if (preset === 'high') {
    return {
      preset,
      effectiveTier: 'high',
      pixelRatioCap: isIos ? 1.85 : 2,
      msaaSamples: 4,
      bloomEnabled: true,
      bloomScale: isMobile ? 0.65 : 0.75,
      fxaaEnabled: false,
      starCount: 240,
      maxShards: 64,
      envResolution: 256,
      maxAnisotropy: 8,
    };
  }

  // Auto: tuned for crisp visuals + smooth 60/120fps without iOS WebGL memory pressure
  if (isIos || isMobile) {
    return {
      preset: 'auto',
      effectiveTier: 'medium',
      pixelRatioCap: isIos ? 1.75 : 1.65,
      msaaSamples: isSafari ? 4 : 2,
      bloomEnabled: true,
      bloomScale: 0.5,
      fxaaEnabled: false,
      starCount: 140,
      maxShards: 42,
      envResolution: 128,
      maxAnisotropy: 4,
    };
  }

  return {
    preset: 'auto',
    effectiveTier: 'high',
    pixelRatioCap: 2,
    msaaSamples: 4,
    bloomEnabled: true,
    bloomScale: 0.75,
    fxaaEnabled: false,
    starCount: 220,
    maxShards: 56,
    envResolution: 256,
    maxAnisotropy: 8,
  };
}
