import { describe, expect, it } from 'vitest';
import { validateFleet } from '../src/game/engine.mjs';
import {
  buildShareableMatchCard,
  createDefaultProfile,
  generateDailyFleet,
  getDailyChallengeNumber,
  getProfileAccuracy,
  getRankTier,
  isThemeUnlocked,
  recordMatchOutcome,
} from '../src/game/progression';

describe('Daily Prism, player progression, unlockable themes & shareable result card', () => {
  it('generates identical valid fleets for the same date key and different fleets for different dates', () => {
    const fleetA1 = generateDailyFleet('2026-12-15');
    const fleetA2 = generateDailyFleet('2026-12-15');
    const fleetB = generateDailyFleet('2026-12-16');

    expect(validateFleet(fleetA1)).toBe(true);
    expect(validateFleet(fleetB)).toBe(true);
    expect(fleetA1).toEqual(fleetA2);
    expect(fleetA1).not.toEqual(fleetB);
    expect(getDailyChallengeNumber('2026-12-15')).toBe(1);
    expect(getDailyChallengeNumber('2026-12-16')).toBe(2);
  });

  it('tracks wins, accuracy, daily streaks, rank tiers, and theme unlocks cleanly', () => {
    let profile = createDefaultProfile();
    expect(getRankTier(profile)).toBe('cadet');
    expect(isThemeUnlocked(profile, 'cyber')).toBe(true);
    expect(isThemeUnlocked(profile, 'solar')).toBe(false);
    expect(isThemeUnlocked(profile, 'amethyst')).toBe(false);
    expect(isThemeUnlocked(profile, 'emerald')).toBe(false);

    // Daily win with 4x combo unlocks both Amethyst (daily win) and Emerald (4x chain)
    let res = recordMatchOutcome(profile, {
      won: true,
      isOnline: false,
      isDaily: true,
      dailyDateKey: '2026-12-15',
      botDifficulty: 'operator',
      shots: 34,
      hits: 20,
      maxCombo: 4,
    });
    profile = res.profile;
    expect(res.newlyUnlockedThemes).toEqual(['amethyst', 'emerald']);
    expect(profile.dailyStreak).toBe(1);
    expect(profile.dailyHistory['2026-12-15']?.shots).toBe(34);
    expect(getProfileAccuracy(profile)).toBe(59);

    // Consecutive daily win increments streak
    res = recordMatchOutcome(profile, {
      won: true,
      isOnline: false,
      isDaily: true,
      dailyDateKey: '2026-12-16',
      botDifficulty: 'operator',
      shots: 30,
      hits: 20,
      maxCombo: 3,
    });
    profile = res.profile;
    expect(profile.dailyStreak).toBe(2);
    expect(res.newlyUnlockedThemes).toEqual([]);

    // Third overall win promotes to Operator and unlocks Solar Flare
    res = recordMatchOutcome(profile, {
      won: true,
      isOnline: true,
      isDaily: false,
      shots: 40,
      hits: 20,
      maxCombo: 2,
    });
    profile = res.profile;
    expect(profile.wins).toBe(3);
    expect(profile.onlineWins).toBe(1);
    expect(getRankTier(profile)).toBe('operator');
    expect(res.newlyUnlockedThemes).toEqual(['solar']);
  });

  it('builds a clean 10×10 emoji shareable card for Daily Prism', () => {
    const card = buildShareableMatchCard({
      won: true,
      isDaily: true,
      dailyDateKey: '2026-12-15',
      shots: 32,
      accuracy: 63,
      maxCombo: 4,
      enemyBoard: {
        shots: {
          '0,0': 'hit',
          '0,1': 'miss',
          '1,0': 'hit',
        },
        shatteredResonators: [
          { id: 'spark-1', type: 'spark', size: 1, row: 0, col: 0, orientation: 'h' },
        ],
      },
      url: 'https://prism-strike.vladfidem.workers.dev',
      labels: {
        win: 'VICTORY',
        loss: 'DEFEAT',
        shotsUnit: 'shots',
        comboUnit: 'chain',
      },
    });

    expect(card).toContain('PRISM STRIKE · DAILY #1 (2026-12-15)');
    expect(card).toContain('🏆 VICTORY · 32 shots · 63% · 4× chain');
    expect(card).toContain('🟨⬜🟦🟦🟦🟦🟦🟦🟦🟦');
    expect(card).toContain('🟥🟦🟦🟦🟦🟦🟦🟦🟦🟦');
    expect(card).toContain('https://prism-strike.vladfidem.workers.dev');
  });
});
