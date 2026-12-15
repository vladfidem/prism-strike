export const INITIAL_ELO = 1000;
export const MIN_ELO = 100;
export const NICKNAME_MIN_LEN = 3;
export const NICKNAME_MAX_LEN = 16;

const SYNC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const NICKNAME_PATTERN = /^[A-Za-zА-Яа-яІіЇїЄєҐґ0-9 _-]+$/;
const SYNC_CODE_PATTERN = /^PRSM-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
const PLAYER_ID_PATTERN = /^[A-Za-z0-9_-]{12,64}$/;

export function isValidPlayerId(raw) {
  return typeof raw === 'string' && PLAYER_ID_PATTERN.test(raw);
}

export function validateNickname(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, reason: 'nickname-invalid' };
  }
  const normalized = raw.trim().replace(/\s+/g, ' ');
  if (normalized.length < NICKNAME_MIN_LEN) {
    return { ok: false, reason: 'nickname-too-short' };
  }
  if (normalized.length > NICKNAME_MAX_LEN) {
    return { ok: false, reason: 'nickname-too-long' };
  }
  if (!NICKNAME_PATTERN.test(normalized)) {
    return { ok: false, reason: 'nickname-invalid' };
  }
  return {
    ok: true,
    nickname: normalized,
    nicknameLower: normalized.toLowerCase(),
  };
}

export function normalizeSyncCode(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (cleaned.length === 12 && cleaned.startsWith('PRSM')) {
    return `PRSM-${cleaned.slice(4, 8)}-${cleaned.slice(8, 12)}`;
  }
  if (cleaned.length === 8) {
    return `PRSM-${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}`;
  }
  return raw.trim().toUpperCase();
}

export function isValidSyncCode(code) {
  return typeof code === 'string' && SYNC_CODE_PATTERN.test(code);
}

export function generateSyncCode(getBytes) {
  const bytes = getBytes(8);
  let partA = '';
  let partB = '';
  for (let i = 0; i < 4; i += 1) {
    partA += SYNC_ALPHABET[bytes[i] % SYNC_ALPHABET.length];
    partB += SYNC_ALPHABET[bytes[i + 4] % SYNC_ALPHABET.length];
  }
  return `PRSM-${partA}-${partB}`;
}

export function computeEloUpdate(winnerElo, loserElo, kFactor = 32) {
  const wBefore = Number.isFinite(winnerElo) ? Math.round(winnerElo) : INITIAL_ELO;
  const lBefore = Number.isFinite(loserElo) ? Math.round(loserElo) : INITIAL_ELO;
  const expectedWin = 1 / (1 + 10 ** ((lBefore - wBefore) / 400));
  const gain = Math.max(8, Math.round(kFactor * (1 - expectedWin)));
  const wAfter = wBefore + gain;
  const lAfter = Math.max(MIN_ELO, lBefore - gain);
  return {
    winnerBefore: wBefore,
    winnerAfter: wAfter,
    winnerDelta: wAfter - wBefore,
    loserBefore: lBefore,
    loserAfter: lAfter,
    loserDelta: lAfter - lBefore,
  };
}

export function isBetterDailyScore(candidate, existing) {
  if (!existing) return true;
  const cWon = candidate.won ? 1 : 0;
  const eWon = existing.won ? 1 : 0;
  if (cWon !== eWon) return cWon > eWon;
  if (candidate.shots !== existing.shots) return candidate.shots < existing.shots;
  return candidate.accuracy > existing.accuracy;
}
