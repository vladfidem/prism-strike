import { describe, expect, it } from 'vitest';
import {
  INITIAL_ELO,
  computeEloUpdate,
  isValidSyncCode,
  normalizeSyncCode,
  validateNickname,
} from '../src/game/elo.mjs';
import { createMemoryProfileStore } from '../worker/d1-store.mjs';

describe('Cloud profile, unique nicknames, Sync Code transfer, ELO & leaderboards', () => {
  it('validates nicknames (Latin + Ukrainian) and normalizes sync codes', () => {
    expect(validateNickname('  NeonFox  ')).toEqual({
      ok: true,
      nickname: 'NeonFox',
      nicknameLower: 'neonfox',
    });
    expect(validateNickname('Призма_01')).toEqual({
      ok: true,
      nickname: 'Призма_01',
      nicknameLower: 'призма_01',
    });
    expect(validateNickname('ab')).toEqual({ ok: false, reason: 'nickname-too-short' });
    expect(validateNickname('12345678901234567')).toEqual({ ok: false, reason: 'nickname-too-long' });
    expect(validateNickname('bad<script>')).toEqual({ ok: false, reason: 'nickname-invalid' });

    const norm = normalizeSyncCode('prsmabcd2345');
    expect(norm).toBe('PRSM-ABCD-2345');
    expect(isValidSyncCode(norm)).toBe(true);
    expect(isValidSyncCode('PRSM-0000-1111')).toBe(false); // 0 and 1 excluded from alphabet
  });

  it('computes standard ELO updates with upset bonuses and floor protection', () => {
    const even = computeEloUpdate(1000, 1000);
    expect(even.winnerDelta).toBe(16);
    expect(even.loserDelta).toBe(-16);

    const upset = computeEloUpdate(900, 1200);
    expect(upset.winnerDelta).toBeGreaterThan(24);
    expect(upset.winnerAfter).toBe(900 + upset.winnerDelta);

    const floor = computeEloUpdate(1200, 102);
    expect(floor.loserAfter).toBe(100);
  });

  it('enforces case-insensitive unique nicknames and transfers full profile via Sync Code', async () => {
    const store = createMemoryProfileStore();
    const p1 = 'player_alpha_0001';
    const p2 = 'player_beta_00002';

    const s1 = await store.syncProfile({
      playerId: p1,
      gamesPlayed: 5,
      wins: 4,
      onlineWins: 2,
      totalShots: 120,
      totalHits: 80,
      bestCombo: 5,
      dailyStreak: 2,
      selectedTheme: 'emerald',
      dailyHistory: {
        '2026-12-15': { dateKey: '2026-12-15', won: true, shots: 29, accuracy: 69, maxCombo: 5 },
      },
    });
    expect(s1.ok).toBe(true);
    if (!s1.ok) return;
    expect(isValidSyncCode(s1.profile.syncCode)).toBe(true);

    // Claim unique nickname for p1
    const c1 = await store.claimNickname(p1, 'CyberWolf');
    expect(c1.ok).toBe(true);

    // Different player cannot claim same nickname (even different case)
    const c2Conflict = await store.claimNickname(p2, 'cyberwolf');
    expect(c2Conflict.ok).toBe(false);
    if (!c2Conflict.ok) {
      expect(c2Conflict.status).toBe(409);
      expect(c2Conflict.reason).toBe('nickname-taken');
    }

    // Same player can update casing of their own nickname
    const c1Recase = await store.claimNickname(p1, 'CYBERWOLF');
    expect(c1Recase.ok).toBe(true);

    // Changing nickname frees the old nickname for another player
    const c1Rename = await store.claimNickname(p1, 'NeonFox');
    expect(c1Rename.ok).toBe(true);
    if (!c1Rename.ok) return;
    expect(c1Rename.profile.nickname).toBe('NeonFox');

    const c2ClaimsOld = await store.claimNickname(p2, 'CyberWolf');
    expect(c2ClaimsOld.ok).toBe(true);
    if (!c2ClaimsOld.ok) return;
    expect(c2ClaimsOld.profile.nickname).toBe('CyberWolf');

    // Original player can no longer reclaim their old nickname once taken by p2
    const c1ReclaimOld = await store.claimNickname(p1, 'cyberwolf');
    expect(c1ReclaimOld.ok).toBe(false);
    if (!c1ReclaimOld.ok) {
      expect(c1ReclaimOld.status).toBe(409);
      expect(c1ReclaimOld.reason).toBe('nickname-taken');
    }

    // Second device links via Sync Code and receives full progress + theme + daily history
    const linked = await store.linkBySyncCode(s1.profile.syncCode!.replaceAll('-', '').toLowerCase());
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    expect(linked.profile.playerId).toBe(p1);
    expect(linked.profile.nickname).toBe('NeonFox');
    expect(linked.profile.wins).toBe(4);
    expect(linked.profile.selectedTheme).toBe('emerald');
    expect(linked.profile.dailyHistory['2026-12-15']?.shots).toBe(29);
  });

  it('records authoritative online ELO and ranks Daily & ELO leaderboards accurately', async () => {
    const store = createMemoryProfileStore();
    const p1 = 'player_one_111111';
    const p2 = 'player_two_222222';

    await store.claimNickname(p1, 'Alpha');
    await store.claimNickname(p2, 'Bravo');

    await store.syncProfile({
      playerId: p1,
      gamesPlayed: 1,
      wins: 1,
      onlineWins: 1,
      dailyHistory: {
        '2026-12-15': { dateKey: '2026-12-15', won: true, shots: 36, accuracy: 56, maxCombo: 3 },
      },
    });
    await store.syncProfile({
      playerId: p2,
      gamesPlayed: 1,
      wins: 1,
      onlineWins: 0,
      dailyHistory: {
        '2026-12-15': { dateKey: '2026-12-15', won: true, shots: 28, accuracy: 71, maxCombo: 4 },
      },
    });

    const eloRes = await store.recordOnlineMatchElo(p1, p2);
    expect(eloRes).not.toBeNull();
    expect(eloRes?.winner.after).toBe(INITIAL_ELO + 16);
    expect(eloRes?.loser.after).toBe(INITIAL_ELO - 16);

    // Daily leaderboard: Bravo (28 shots) ranks #1 ahead of Alpha (36 shots)
    const dailyLb = await store.getLeaderboard({ tab: 'daily', dateKey: '2026-12-15', playerId: p1 });
    expect(dailyLb.ok).toBe(true);
    if (dailyLb.ok && dailyLb.tab === 'daily') {
      expect(dailyLb.entries[0]?.nickname).toBe('Bravo');
      expect(dailyLb.entries[0]?.shots).toBe(28);
      expect(dailyLb.entries[1]?.nickname).toBe('Alpha');
      expect(dailyLb.entries[1]?.isSelf).toBe(true);
    }

    // ELO leaderboard: Alpha (1016) ranks #1 ahead of Bravo (984)
    const eloLb = await store.getLeaderboard({ tab: 'elo', playerId: p2 });
    expect(eloLb.ok).toBe(true);
    if (eloLb.ok && eloLb.tab === 'elo') {
      expect(eloLb.entries[0]?.nickname).toBe('Alpha');
      expect(eloLb.entries[0]?.elo).toBe(1016);
      expect(eloLb.entries[1]?.nickname).toBe('Bravo');
      expect(eloLb.entries[1]?.elo).toBe(984);
      expect(eloLb.entries[1]?.isSelf).toBe(true);
    }
  });
});
