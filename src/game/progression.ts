import {
  BOARD_SIZE,
  coordKey,
  generateRandomFleet,
  getResonatorCells,
  type PlacedResonator,
  type PlayerBoardView,
} from './engine.mjs';
import { INITIAL_ELO, isValidPlayerId } from './elo.mjs';
import type { BotDifficulty } from './ai';

export type ArenaThemeId = 'cyber' | 'solar' | 'amethyst' | 'emerald';
export type RankTierId = 'cadet' | 'operator' | 'prism_master' | 'architect';

export interface ArenaThemeSpec {
  readonly id: ArenaThemeId;
  readonly primaryHex: number;
  readonly secondaryHex: number;
  readonly bgHex: number;
  readonly chromeColor: string;
  readonly swatchA: string;
  readonly swatchB: string;
}

export const ARENA_THEMES: readonly ArenaThemeSpec[] = Object.freeze([
  Object.freeze({
    id: 'cyber',
    primaryHex: 0x12f2ff,
    secondaryHex: 0xff2bd6,
    bgHex: 0x05030c,
    chromeColor: '#030107',
    swatchA: '#2ef2ff',
    swatchB: '#ff2e97',
  }),
  Object.freeze({
    id: 'solar',
    primaryHex: 0xffae2b,
    secondaryHex: 0xff3b5c,
    bgHex: 0x0a0408,
    chromeColor: '#050204',
    swatchA: '#ffae2b',
    swatchB: '#ff3b5c',
  }),
  Object.freeze({
    id: 'amethyst',
    primaryHex: 0xb666ff,
    secondaryHex: 0xff3ba7,
    bgHex: 0x070312,
    chromeColor: '#040108',
    swatchA: '#b666ff',
    swatchB: '#ff3ba7',
  }),
  Object.freeze({
    id: 'emerald',
    primaryHex: 0x22ff99,
    secondaryHex: 0xff6b35,
    bgHex: 0x030b0a,
    chromeColor: '#010504',
    swatchA: '#22ff99',
    swatchB: '#ff6b35',
  }),
]);

export function getArenaTheme(id: ArenaThemeId): ArenaThemeSpec {
  return ARENA_THEMES.find((t) => t.id === id) ?? ARENA_THEMES[0]!;
}

export interface DailyRecord {
  dateKey: string;
  won: boolean;
  shots: number;
  accuracy: number;
  maxCombo: number;
}

export interface PlayerProfile {
  version: 1;
  playerId: string;
  syncCode: string | null;
  nickname: string | null;
  elo: number;
  gamesPlayed: number;
  wins: number;
  onlineWins: number;
  architectWins: number;
  totalShots: number;
  totalHits: number;
  bestCombo: number;
  dailyStreak: number;
  lastDailyWonDate: string | null;
  dailyHistory: Record<string, DailyRecord>;
  selectedTheme: ArenaThemeId;
}

const STORAGE_KEY = 'prism-strike:profile:v1';
const NICKNAME_PROMPT_KEY = 'prism-strike:nickname-prompt:v1';
const DAILY_EPOCH_UTC = Date.UTC(2026, 11, 15); // 2026-12-15 -> Daily #1

export type NicknamePromptState = 'unseen' | 'dismissed' | 'completed';
const MAX_DAILY_HISTORY = 60;

export function generateClientPlayerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const part = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
  return `ps_${part()}${part()}${part()}`;
}

export function createDefaultProfile(playerId = generateClientPlayerId()): PlayerProfile {
  return {
    version: 1,
    playerId,
    syncCode: null,
    nickname: null,
    elo: INITIAL_ELO,
    gamesPlayed: 0,
    wins: 0,
    onlineWins: 0,
    architectWins: 0,
    totalShots: 0,
    totalHits: 0,
    bestCombo: 0,
    dailyStreak: 0,
    lastDailyWonDate: null,
    dailyHistory: {},
    selectedTheme: 'cyber',
  };
}

export function getLocalDateKey(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateKeyUtc(dateKey: string): number {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return DAILY_EPOCH_UTC;
  }
  return Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!);
}

export function getDailyChallengeNumber(dateKey: string): number {
  const diffDays = Math.floor((parseDateKeyUtc(dateKey) - DAILY_EPOCH_UTC) / 86_400_000);
  return Math.max(1, diffDays + 1);
}

export function isConsecutiveDate(prevDateKey: string | null, nextDateKey: string): boolean {
  if (!prevDateKey) return false;
  const diffDays = Math.round((parseDateKeyUtc(nextDateKey) - parseDateKeyUtc(prevDateKey)) / 86_400_000);
  return diffDays === 1;
}

/** Deterministic 32-bit FNV-1a hash + Mulberry32 PRNG for cross-device Daily Prism fleets. */
export function createSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDailyFleet(dateKey: string): PlacedResonator[] {
  return generateRandomFleet(createSeededRng(`prism-strike:daily:${dateKey}`));
}

export function getDailyWinsCount(profile: PlayerProfile): number {
  let count = 0;
  for (const rec of Object.values(profile.dailyHistory)) {
    if (rec.won) count += 1;
  }
  return count;
}

export function isThemeUnlocked(profile: PlayerProfile, themeId: ArenaThemeId): boolean {
  switch (themeId) {
    case 'cyber':
      return true;
    case 'solar':
      return profile.wins >= 3;
    case 'amethyst':
      return profile.architectWins >= 1 || getDailyWinsCount(profile) >= 1;
    case 'emerald':
      return profile.bestCombo >= 4;
  }
}

export function getUnlockedThemes(profile: PlayerProfile): ArenaThemeId[] {
  return ARENA_THEMES.filter((t) => isThemeUnlocked(profile, t.id)).map((t) => t.id);
}

export function getRankTier(profile: PlayerProfile): RankTierId {
  if (profile.wins >= 25 || profile.architectWins >= 3) return 'architect';
  if (profile.wins >= 10) return 'prism_master';
  if (profile.wins >= 3) return 'operator';
  return 'cadet';
}

export function getProfileAccuracy(profile: PlayerProfile): number {
  if (profile.totalShots <= 0) return 0;
  return Math.round((profile.totalHits / profile.totalShots) * 100);
}

export interface MatchOutcomeInput {
  won: boolean;
  isOnline: boolean;
  isDaily: boolean;
  dailyDateKey?: string;
  botDifficulty?: BotDifficulty;
  shots: number;
  hits: number;
  maxCombo: number;
}

export function recordMatchOutcome(
  prev: PlayerProfile,
  outcome: MatchOutcomeInput,
): { profile: PlayerProfile; newlyUnlockedThemes: ArenaThemeId[] } {
  const beforeUnlocked = new Set(getUnlockedThemes(prev));
  const nextDailyHistory: Record<string, DailyRecord> = { ...prev.dailyHistory };

  let dailyStreak = prev.dailyStreak;
  let lastDailyWonDate = prev.lastDailyWonDate;

  if (outcome.isDaily && outcome.dailyDateKey) {
    const key = outcome.dailyDateKey;
    const accuracy = outcome.shots > 0 ? Math.round((outcome.hits / outcome.shots) * 100) : 0;
    const existing = nextDailyHistory[key];
    // Keep best daily result: a win beats a loss, and fewer shots beats more shots
    const shouldReplace =
      !existing ||
      (outcome.won && !existing.won) ||
      (outcome.won === existing.won && outcome.shots < existing.shots);
    if (shouldReplace) {
      nextDailyHistory[key] = {
        dateKey: key,
        won: outcome.won,
        shots: outcome.shots,
        accuracy,
        maxCombo: outcome.maxCombo,
      };
    }

    if (outcome.won && lastDailyWonDate !== key) {
      dailyStreak = isConsecutiveDate(lastDailyWonDate, key) ? dailyStreak + 1 : 1;
      lastDailyWonDate = key;
    }

    // Prune oldest records beyond MAX_DAILY_HISTORY
    const keys = Object.keys(nextDailyHistory).sort();
    while (keys.length > MAX_DAILY_HISTORY) {
      const oldest = keys.shift();
      if (oldest) delete nextDailyHistory[oldest];
    }
  }

  const next: PlayerProfile = {
    version: 1,
    playerId: prev.playerId,
    syncCode: prev.syncCode,
    nickname: prev.nickname,
    elo: prev.elo,
    gamesPlayed: prev.gamesPlayed + 1,
    wins: prev.wins + (outcome.won ? 1 : 0),
    onlineWins: prev.onlineWins + (outcome.won && outcome.isOnline ? 1 : 0),
    architectWins: prev.architectWins + (outcome.won && !outcome.isOnline && outcome.botDifficulty === 'architect' ? 1 : 0),
    totalShots: prev.totalShots + Math.max(0, outcome.shots),
    totalHits: prev.totalHits + Math.max(0, outcome.hits),
    bestCombo: Math.max(prev.bestCombo, outcome.maxCombo),
    dailyStreak,
    lastDailyWonDate,
    dailyHistory: nextDailyHistory,
    selectedTheme: prev.selectedTheme,
  };

  const newlyUnlockedThemes = getUnlockedThemes(next).filter((id) => !beforeUnlocked.has(id));
  return { profile: next, newlyUnlockedThemes };
}

export function loadPlayerProfile(): PlayerProfile {
  if (typeof window === 'undefined') return createDefaultProfile();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultProfile();
    const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
    const base = createDefaultProfile();
    const themeValid = ARENA_THEMES.some((t) => t.id === parsed.selectedTheme);
    const merged: PlayerProfile = {
      version: 1,
      playerId: isValidPlayerId(parsed.playerId) ? parsed.playerId : base.playerId,
      syncCode: typeof parsed.syncCode === 'string' && parsed.syncCode.length > 0 ? parsed.syncCode : null,
      nickname: typeof parsed.nickname === 'string' && parsed.nickname.trim().length > 0 ? parsed.nickname.trim() : null,
      elo: typeof parsed.elo === 'number' && Number.isFinite(parsed.elo) && parsed.elo >= 100 ? Math.round(parsed.elo) : INITIAL_ELO,
      gamesPlayed: typeof parsed.gamesPlayed === 'number' && parsed.gamesPlayed >= 0 ? parsed.gamesPlayed : base.gamesPlayed,
      wins: typeof parsed.wins === 'number' && parsed.wins >= 0 ? parsed.wins : base.wins,
      onlineWins: typeof parsed.onlineWins === 'number' && parsed.onlineWins >= 0 ? parsed.onlineWins : base.onlineWins,
      architectWins: typeof parsed.architectWins === 'number' && parsed.architectWins >= 0 ? parsed.architectWins : base.architectWins,
      totalShots: typeof parsed.totalShots === 'number' && parsed.totalShots >= 0 ? parsed.totalShots : base.totalShots,
      totalHits: typeof parsed.totalHits === 'number' && parsed.totalHits >= 0 ? parsed.totalHits : base.totalHits,
      bestCombo: typeof parsed.bestCombo === 'number' && parsed.bestCombo >= 0 ? parsed.bestCombo : base.bestCombo,
      dailyStreak: typeof parsed.dailyStreak === 'number' && parsed.dailyStreak >= 0 ? parsed.dailyStreak : base.dailyStreak,
      lastDailyWonDate: typeof parsed.lastDailyWonDate === 'string' ? parsed.lastDailyWonDate : null,
      dailyHistory: parsed.dailyHistory && typeof parsed.dailyHistory === 'object' ? parsed.dailyHistory : {},
      selectedTheme: themeValid ? (parsed.selectedTheme as ArenaThemeId) : 'cyber',
    };
    if (!isThemeUnlocked(merged, merged.selectedTheme)) {
      merged.selectedTheme = 'cyber';
    }
    return merged;
  } catch {
    return createDefaultProfile();
  }
}

export function savePlayerProfile(profile: PlayerProfile): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function loadNicknamePromptState(): NicknamePromptState {
  if (typeof window === 'undefined') return 'unseen';
  try {
    const raw = window.localStorage.getItem(NICKNAME_PROMPT_KEY);
    if (raw === 'dismissed' || raw === 'completed') return raw;
    return 'unseen';
  } catch {
    return 'unseen';
  }
}

export function saveNicknamePromptState(state: NicknamePromptState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NICKNAME_PROMPT_KEY, state);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export interface ShareCardParams {
  won: boolean;
  isDaily: boolean;
  dailyDateKey?: string;
  shots: number;
  accuracy: number;
  maxCombo: number;
  enemyBoard: Pick<PlayerBoardView, 'shots' | 'shatteredResonators'>;
  url?: string;
  labels: {
    win: string;
    loss: string;
    shotsUnit: string;
    comboUnit: string;
  };
}

/** Builds a Wordle-style shareable text card with a crisp 10×10 emoji battle trace. */
export function buildShareableMatchCard(params: ShareCardParams): string {
  const shatteredKeys = new Set<string>();
  for (const res of params.enemyBoard.shatteredResonators) {
    for (const c of getResonatorCells(res)) {
      shatteredKeys.add(coordKey(c.row, c.col));
    }
  }

  const rows: string[] = [];
  for (let r = 0; r < BOARD_SIZE; r += 1) {
    let line = '';
    for (let c = 0; c < BOARD_SIZE; c += 1) {
      const key = coordKey(r, c);
      const mark = params.enemyBoard.shots[key];
      if (mark === 'hit') {
        line += shatteredKeys.has(key) ? '🟨' : '🟥';
      } else if (mark === 'miss' || mark === 'cleared') {
        line += '⬜';
      } else {
        line += '🟦';
      }
    }
    rows.push(line);
  }

  const header =
    params.isDaily && params.dailyDateKey
      ? `PRISM STRIKE · DAILY #${getDailyChallengeNumber(params.dailyDateKey)} (${params.dailyDateKey})`
      : 'PRISM STRIKE';
  const badge = params.won ? `🏆 ${params.labels.win}` : `⚡ ${params.labels.loss}`;
  const summary = `${badge} · ${params.shots} ${params.labels.shotsUnit} · ${params.accuracy}% · ${params.maxCombo}× ${params.labels.comboUnit}`;
  const lines = [header, summary, '', ...rows];
  if (params.url) {
    lines.push('', params.url);
  }
  return lines.join('\n');
}
