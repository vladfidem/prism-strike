import { describe, expect, it } from 'vitest';
import { detectMobileOrSafari, resolveQualityProfile } from '../src/scene/quality';

describe('quality profile detection and adaptive pixel budgets', () => {
  const IPHONE_ENV = {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    maxTouchPoints: 5,
    devicePixelRatio: 3,
    viewportWidth: 390,
    viewportHeight: 844,
  };

  const IPAD_PRO_12_ENV = {
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 5,
    devicePixelRatio: 2,
    viewportWidth: 1024,
    viewportHeight: 1366,
  };

  const ANDROID_ENV = {
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    maxTouchPoints: 5,
    devicePixelRatio: 2.625,
    viewportWidth: 412,
    viewportHeight: 915,
  };

  const DESKTOP_RETINA_ENV = {
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    platform: 'MacIntel',
    maxTouchPoints: 0,
    devicePixelRatio: 2,
    viewportWidth: 1440,
    viewportHeight: 900,
  };

  it('detects iOS iPhone, iPadOS MacIntel touch, Android, and desktop accurately via injected env', () => {
    expect(detectMobileOrSafari(IPHONE_ENV)).toEqual({ isIos: true, isSafari: true, isMobile: true });
    expect(detectMobileOrSafari(IPAD_PRO_12_ENV)).toEqual({ isIos: true, isSafari: true, isMobile: true });
    expect(detectMobileOrSafari(ANDROID_ENV)).toEqual({ isIos: false, isSafari: false, isMobile: true });
    expect(detectMobileOrSafari(DESKTOP_RETINA_ENV)).toEqual({ isIos: false, isSafari: false, isMobile: false });
  });

  it('starts Auto at 2x on iPhone and retains full Retina headroom and fixed presets', () => {
    const auto = resolveQualityProfile('auto', IPHONE_ENV);
    expect(auto.adaptive).toBe(true);
    expect(auto.dprStart).toBe(2);
    expect(auto.dprCeiling).toBe(3);
    expect(auto.dprFloor).toBe(1.5);
    expect(auto.msaaSamples).toBe(2);
    expect(auto.maxFlashLights).toBe(2);
    expect(auto.staticGrain).toBe(true);
    expect(auto.targetFpsCap).toBe(60);

    const high = resolveQualityProfile('high', IPHONE_ENV);
    expect(high.adaptive).toBe(false);
    expect(high.dprStart).toBe(3);
    expect(high.dprCeiling).toBe(3);
    expect(high.msaaSamples).toBe(2);

    const med = resolveQualityProfile('medium', IPHONE_ENV);
    expect(med.adaptive).toBe(false);
    expect(med.dprStart).toBe(2);
    expect(med.dprCeiling).toBe(2);
    expect(med.maxShards).toBeLessThan(auto.maxShards);
  });

  it('caps large iPad screens to the ~4.5 Mp pixel budget so GPU stays smooth', () => {
    const ipadHigh = resolveQualityProfile('high', IPAD_PRO_12_ENV);
    const totalPixels =
      IPAD_PRO_12_ENV.viewportWidth * IPAD_PRO_12_ENV.viewportHeight * ipadHigh.dprCeiling * ipadHigh.dprCeiling;
    expect(ipadHigh.dprCeiling).toBeLessThan(2);
    expect(ipadHigh.dprCeiling).toBeGreaterThanOrEqual(1.5);
    expect(totalPixels).toBeLessThanOrEqual(4_550_000);
    expect(ipadHigh.dprFloor).toBeLessThanOrEqual(ipadHigh.dprStart);
    expect(ipadHigh.dprStart).toBeLessThanOrEqual(ipadHigh.dprCeiling);
  });

  it('starts desktop Auto at 1.5x with 2x MSAA while keeping High at fixed 2x with 4x MSAA', () => {
    const auto = resolveQualityProfile('auto', DESKTOP_RETINA_ENV);
    expect(auto.adaptive).toBe(true);
    expect(auto.dprStart).toBe(1.5);
    expect(auto.dprCeiling).toBe(2);
    expect(auto.dprFloor).toBe(1);
    expect(auto.msaaSamples).toBe(2);
    expect(auto.maxFlashLights).toBe(4);
    expect(auto.staticGrain).toBe(false);
    expect(auto.targetFpsCap).toBe(60);
    expect(auto.bloomEnabled).toBe(true);

    const high = resolveQualityProfile('high', DESKTOP_RETINA_ENV);
    expect(high).toMatchObject({ adaptive: false, dprStart: 2, dprFloor: 2, msaaSamples: 4 });

    const med = resolveQualityProfile('medium', DESKTOP_RETINA_ENV);
    expect(med.adaptive).toBe(false);
    expect(med.dprStart).toBe(1.5);
    expect(med.msaaSamples).toBe(2);
  });
});
