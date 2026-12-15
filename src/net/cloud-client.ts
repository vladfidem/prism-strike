import type { PlayerProfile } from '../game/progression';
import type { DailyLeaderboardEntry, EloLeaderboardEntry } from '../../worker/d1-store.mjs';

export type LeaderboardTab = 'daily' | 'elo';

export interface DailyLeaderboardData {
  tab: 'daily';
  dateKey: string;
  entries: DailyLeaderboardEntry[];
  selfEntry: DailyLeaderboardEntry | null;
}

export interface EloLeaderboardData {
  tab: 'elo';
  entries: EloLeaderboardEntry[];
  selfEntry: EloLeaderboardEntry | null;
}

export type LeaderboardData = DailyLeaderboardData | EloLeaderboardData;

export async function syncCloudProfile(profile: PlayerProfile): Promise<PlayerProfile | null> {
  try {
    const res = await fetch('/api/profile/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; profile?: PlayerProfile };
    return data.ok && data.profile ? data.profile : null;
  } catch {
    return null;
  }
}

export async function claimCloudNickname(
  playerId: string,
  nickname: string,
): Promise<{ ok: true; profile: PlayerProfile } | { ok: false; reason: string }> {
  try {
    const res = await fetch('/api/profile/nickname', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId, nickname }),
      cache: 'no-store',
    });
    const data = (await res.json()) as { ok?: boolean; profile?: PlayerProfile; reason?: string };
    if (res.ok && data.ok && data.profile) {
      return { ok: true, profile: data.profile };
    }
    return { ok: false, reason: data.reason ?? 'network-error' };
  } catch {
    return { ok: false, reason: 'network-error' };
  }
}

export async function linkCloudProfile(
  syncCode: string,
): Promise<{ ok: true; profile: PlayerProfile } | { ok: false; reason: string }> {
  try {
    const res = await fetch('/api/profile/link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncCode }),
      cache: 'no-store',
    });
    const data = (await res.json()) as { ok?: boolean; profile?: PlayerProfile; reason?: string };
    if (res.ok && data.ok && data.profile) {
      return { ok: true, profile: data.profile };
    }
    return { ok: false, reason: data.reason ?? 'network-error' };
  } catch {
    return { ok: false, reason: 'network-error' };
  }
}

export async function fetchCloudLeaderboard(
  tab: LeaderboardTab,
  dateKey: string,
  playerId: string,
): Promise<LeaderboardData | null> {
  try {
    const qs = new URLSearchParams({
      tab,
      date: dateKey,
      pid: playerId,
    }).toString();
    const res = await fetch(`/api/leaderboard?${qs}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean } & Partial<LeaderboardData>;
    if (!data.ok || !Array.isArray(data.entries)) return null;
    if (data.tab === 'daily') {
      return {
        tab: 'daily',
        dateKey: data.dateKey ?? dateKey,
        entries: data.entries as DailyLeaderboardEntry[],
        selfEntry: (data.selfEntry as DailyLeaderboardEntry | null) ?? null,
      };
    }
    return {
      tab: 'elo',
      entries: data.entries as EloLeaderboardEntry[],
      selfEntry: (data.selfEntry as EloLeaderboardEntry | null) ?? null,
    };
  } catch {
    return null;
  }
}
