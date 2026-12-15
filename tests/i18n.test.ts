import { describe, expect, it } from 'vitest';
import { DICTIONARIES } from '../src/i18n';

describe('UA / EN localization completeness and combat popup consistency', () => {
  it('provides matching keys across uk and en dictionaries with non-empty values', () => {
    const ukKeys = Object.keys(DICTIONARIES.uk).sort();
    const enKeys = Object.keys(DICTIONARIES.en).sort();
    expect(ukKeys).toEqual(enKeys);

    for (const locale of ['uk', 'en'] as const) {
      const dict = DICTIONARIES[locale];
      expect(dict.stageAriaLabel.length).toBeGreaterThan(0);
      expect(dict.popupHit.length).toBeGreaterThan(0);
      expect(dict.popupShattered.length).toBeGreaterThan(0);
      expect(dict.popupVoid.length).toBeGreaterThan(0);
      expect(dict.popupRicochet.length).toBeGreaterThan(0);
      expect(dict.popupChain(3)).toContain('3');
      expect(dict.popupScan('2+')).toContain('2+');
    }
  });

  it('localizes all combat popups and combo chips in Ukrainian without English leftovers', () => {
    const uk = DICTIONARIES.uk;
    const combatStrings = [
      uk.popupHit,
      uk.popupChain(2),
      uk.popupShattered,
      uk.popupVoid,
      uk.popupScan('1'),
      uk.popupRicochet,
    ];
    for (const text of combatStrings) {
      expect(text).toMatch(/[А-ЯІЇЄҐ]/i);
      expect(text).not.toMatch(/\b(HIT|VOID|CHAIN|SHATTERED|SCAN|RICOCHET)\b/i);
    }
  });

  it('localizes Ukrainian profile and daily labels naturally while preserving ELO', () => {
    const uk = DICTIONARIES.uk;
    expect(uk.profileTabDaily).not.toMatch(/Daily/i);
    expect(uk.profileDailyStreak).not.toMatch(/Daily/i);
    expect(uk.leaderboardDailyEmpty).not.toMatch(/Daily/i);
    expect(uk.dailyBadge(12)).not.toMatch(/Daily/i);
    expect(uk.botDifficultyBlurb.architect).not.toMatch(/OVERDRIVE/);
    expect(uk.profileTabElo).toContain('ELO');
    expect(uk.leaderboardColElo).toBe('ELO');
  });
});
