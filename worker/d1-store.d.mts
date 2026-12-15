import type { PlayerProfile } from '../src/game/progression';

export interface DailyLeaderboardEntry {
  rank: number;
  nickname: string;
  shots: number;
  accuracy: number;
  maxCombo: number;
  elo: number;
  isSelf: boolean;
}

export interface EloLeaderboardEntry {
  rank: number;
  nickname: string;
  elo: number;
  onlineWins: number;
  wins: number;
  isSelf: boolean;
}

export type LeaderboardResponse =
  | {
      ok: true;
      tab: 'daily';
      dateKey: string;
      entries: DailyLeaderboardEntry[];
      selfEntry: DailyLeaderboardEntry | null;
    }
  | {
      ok: true;
      tab: 'elo';
      entries: EloLeaderboardEntry[];
      selfEntry: EloLeaderboardEntry | null;
    }
  | { ok: false; status: number; reason: string };

export interface EloDeltaSummary {
  playerId: string;
  before: number;
  after: number;
  delta: number;
}

export interface ProfileStore {
  syncProfile(input: Partial<PlayerProfile>): Promise<{ ok: true; profile: PlayerProfile } | { ok: false; status: number; reason: string }>;
  claimNickname(playerId: string, rawNickname: string): Promise<{ ok: true; profile: PlayerProfile } | { ok: false; status: number; reason: string }>;
  linkBySyncCode(rawSyncCode: string): Promise<{ ok: true; profile: PlayerProfile } | { ok: false; status: number; reason: string }>;
  recordOnlineMatchElo(winnerId: string | null | undefined, loserId: string | null | undefined): Promise<{ winner: EloDeltaSummary; loser: EloDeltaSummary } | null>;
  getPlayerCallsign(playerId: string | null | undefined): Promise<string | null>;
  getLeaderboard(params: { tab: 'daily' | 'elo'; dateKey?: string; playerId?: string | null }): Promise<LeaderboardResponse>;
}

export function createD1ProfileStore(db: unknown): ProfileStore;
export function createMemoryProfileStore(): ProfileStore;
