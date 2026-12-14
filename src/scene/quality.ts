export type QualityPreset = 'auto' | 'high' | 'medium';

export interface DeviceEnv {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  devicePixelRatio?: number;
  viewportWidth?: number;
  viewportHeight?: number;
}

export interface ResolvedQualityProfile {
  preset: QualityPreset;
  effectiveTier: 'high' | 'medium';
  adaptive: boolean;
  msaaSamples: number;
  dprStart: number;
  dprFloor: number;
  dprCeiling: number;
  /** Backwards-compatible alias for dprCeiling. */
  pixelRatioCap: number;
  bloomEnabled: boolean;
  bloomScale: number;
  bloomStrength: number;
  starCount: number;
  maxShards: number;
  maxAnisotropy: number;
  maxFlashLights: number;
  staticGrain: boolean;
  /** Upper bound on target FPS for the adaptive DPR governor (60 on mobile to keep full DPR crisp). */
  targetFpsCap: number;
}

const STORAGE_KEY = 'prism-strike:quality';
const MOBILE_PIXEL_BUDGET = 4_500_000;
const DESKTOP_PIXEL_BUDGET = 6_000_000;

function roundDpr(v: number): number {
  return Math.round(v * 100) / 100;
}

function readDeviceEnv(env?: DeviceEnv): Required<DeviceEnv> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;
  return {
    userAgent: env?.userAgent ?? nav?.userAgent ?? '',
    platform: env?.platform ?? nav?.platform ?? '',
    maxTouchPoints: env?.maxTouchPoints ?? (typeof nav?.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0),
    devicePixelRatio: env?.devicePixelRatio ?? (win?.devicePixelRatio || 1),
    viewportWidth: env?.viewportWidth ?? (win?.innerWidth || 0),
    viewportHeight: env?.viewportHeight ?? (win?.innerHeight || 0),
  };
}

export function detectMobileOrSafari(env?: DeviceEnv): { isIos: boolean; isSafari: boolean; isMobile: boolean } {
  const resolved = readDeviceEnv(env);
  const ua = resolved.userAgent;
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) || (resolved.platform === 'MacIntel' && resolved.maxTouchPoints > 1);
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

function computeBudgetMaxDpr(width: number, height: number, maxPixels: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  const cssPixels = width * height;
  if (cssPixels <= 0) return Number.POSITIVE_INFINITY;
  return Math.max(1, Math.floor(Math.sqrt(maxPixels / cssPixels) * 100) / 100);
}

export function resolveQualityProfile(preset: QualityPreset, env?: DeviceEnv): ResolvedQualityProfile {
  const resolved = readDeviceEnv(env);
  const { isIos, isMobile } = detectMobileOrSafari(resolved);
  const nativeDpr = Math.max(1, resolved.devicePixelRatio || 1);
  const pixelBudget = isMobile || isIos ? MOBILE_PIXEL_BUDGET : DESKTOP_PIXEL_BUDGET;
  const budgetCap = computeBudgetMaxDpr(resolved.viewportWidth, resolved.viewportHeight, pixelBudget);

  const clampBounds = (rawCeiling: number, rawStart: number, rawFloor: number) => {
    const dprCeiling = roundDpr(Math.max(1, Math.min(nativeDpr, rawCeiling, budgetCap)));
    const dprFloor = roundDpr(Math.max(1, Math.min(rawFloor, dprCeiling)));
    const dprStart = roundDpr(Math.max(dprFloor, Math.min(rawStart, dprCeiling)));
    return { dprStart, dprFloor, dprCeiling };
  };

  if (preset === 'medium') {
    const cap = isMobile ? 2 : 1.5;
    const { dprStart, dprCeiling } = clampBounds(cap, cap, cap);
    return {
      preset,
      effectiveTier: 'medium',
      adaptive: false,
      msaaSamples: 2,
      dprStart,
      dprFloor: dprStart,
      dprCeiling,
      pixelRatioCap: dprCeiling,
      bloomEnabled: true,
      bloomScale: 0.5,
      bloomStrength: 0.62,
      starCount: 180,
      maxShards: 52,
      maxAnisotropy: 4,
      maxFlashLights: isMobile ? 2 : 4,
      staticGrain: isMobile,
      targetFpsCap: isMobile || isIos ? 60 : 240,
    };
  }

  if (preset === 'high') {
    const cap = isMobile ? 3 : 2;
    const { dprStart, dprCeiling } = clampBounds(cap, cap, cap);
    return {
      preset,
      effectiveTier: 'high',
      adaptive: false,
      msaaSamples: isMobile ? 2 : 4,
      dprStart,
      dprFloor: dprStart,
      dprCeiling,
      pixelRatioCap: dprCeiling,
      bloomEnabled: true,
      bloomScale: 0.5,
      bloomStrength: 0.7,
      starCount: 380,
      maxShards: 96,
      maxAnisotropy: 8,
      maxFlashLights: isMobile ? 2 : 4,
      staticGrain: isMobile,
      targetFpsCap: isMobile || isIos ? 60 : 240,
    };
  }

  // Auto (adaptive): maximizes crispness up to native DPR while adapting down under sustained load
  if (isIos || isMobile) {
    const { dprStart, dprFloor, dprCeiling } = clampBounds(3, 2.5, 1.5);
    return {
      preset: 'auto',
      effectiveTier: 'high',
      adaptive: true,
      msaaSamples: 2,
      dprStart,
      dprFloor,
      dprCeiling,
      pixelRatioCap: dprCeiling,
      bloomEnabled: true,
      bloomScale: 0.5,
      bloomStrength: 0.68,
      starCount: 240,
      maxShards: 72,
      maxAnisotropy: 4,
      maxFlashLights: 2,
      staticGrain: true,
      targetFpsCap: 60,
    };
  }

  const { dprStart, dprFloor, dprCeiling } = clampBounds(2, 2, 1);
  return {
    preset: 'auto',
    effectiveTier: 'high',
    adaptive: true,
    msaaSamples: 4,
    dprStart,
    dprFloor,
    dprCeiling,
    pixelRatioCap: dprCeiling,
    bloomEnabled: true,
    bloomScale: 0.5,
    bloomStrength: 0.7,
    starCount: 360,
    maxShards: 90,
    maxAnisotropy: 8,
    maxFlashLights: 4,
    staticGrain: false,
    targetFpsCap: 240,
  };
}
