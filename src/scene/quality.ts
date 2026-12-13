export type QualityPreset = 'auto' | 'high' | 'medium';

export interface ResolvedQualityProfile {
  preset: QualityPreset;
  effectiveTier: 'high' | 'medium';
  aaMode: 'smaa' | 'fxaa';
  pixelRatioCap: number;
  bloomEnabled: boolean;
  bloomScale: number;
  bloomStrength: number;
  starCount: number;
  maxShards: number;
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
  const { isIos, isMobile } = detectMobileOrSafari();

  if (preset === 'medium') {
    return {
      preset,
      effectiveTier: 'medium',
      aaMode: 'fxaa',
      pixelRatioCap: isMobile ? 1.35 : 1.5,
      bloomEnabled: true,
      bloomScale: 0.62,
      bloomStrength: 0.62,
      starCount: 180,
      maxShards: 52,
      maxAnisotropy: 4,
    };
  }

  if (preset === 'high') {
    return {
      preset,
      effectiveTier: 'high',
      aaMode: isMobile ? 'fxaa' : 'smaa',
      pixelRatioCap: isIos ? 1.85 : 2,
      bloomEnabled: true,
      bloomScale: isMobile ? 0.68 : 0.85,
      bloomStrength: 0.7,
      starCount: 380,
      maxShards: 96,
      maxAnisotropy: 8,
    };
  }

  // Auto: zero MSAA ping-pong overhead, screen-space SMAA/FXAA for silky 60/120fps on mobile and desktop
  if (isIos || isMobile) {
    return {
      preset: 'auto',
      effectiveTier: 'medium',
      aaMode: 'fxaa',
      pixelRatioCap: isIos ? 1.75 : 1.65,
      bloomEnabled: true,
      bloomScale: 0.66,
      bloomStrength: 0.66,
      starCount: 240,
      maxShards: 68,
      maxAnisotropy: 4,
    };
  }

  return {
    preset: 'auto',
    effectiveTier: 'high',
    aaMode: 'smaa',
    pixelRatioCap: 2,
    bloomEnabled: true,
    bloomScale: 0.85,
    bloomStrength: 0.7,
    starCount: 360,
    maxShards: 90,
    maxAnisotropy: 8,
  };
}
