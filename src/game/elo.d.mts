export const INITIAL_ELO: number;
export const MIN_ELO: number;
export const NICKNAME_MIN_LEN: number;
export const NICKNAME_MAX_LEN: number;

export function isValidPlayerId(raw: unknown): raw is string;

export function validateNickname(
  raw: unknown,
):
  | { ok: true; nickname: string; nicknameLower: string }
  | { ok: false; reason: 'nickname-too-short' | 'nickname-too-long' | 'nickname-invalid' };

export function normalizeSyncCode(raw: unknown): string;
export function isValidSyncCode(code: unknown): code is string;
export function generateSyncCode(getBytes: (count: number) => Uint8Array): string;

export interface EloUpdateResult {
  winnerBefore: number;
  winnerAfter: number;
  winnerDelta: number;
  loserBefore: number;
  loserAfter: number;
  loserDelta: number;
}

export function computeEloUpdate(winnerElo: number, loserElo: number, kFactor?: number): EloUpdateResult;

export interface DailyScoreCandidate {
  won: boolean | number;
  shots: number;
  accuracy: number;
}

export function isBetterDailyScore(candidate: DailyScoreCandidate, existing: DailyScoreCandidate | null | undefined): boolean;
