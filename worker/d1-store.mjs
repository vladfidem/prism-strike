import {
  INITIAL_ELO,
  computeEloUpdate,
  generateSyncCode,
  isBetterDailyScore,
  isValidPlayerId,
  isValidSyncCode,
  normalizeSyncCode,
  validateNickname,
} from '../src/game/elo.mjs';

const VALID_THEMES = new Set(['cyber', 'solar', 'amethyst', 'emerald']);
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function randomBytes(count) {
  return crypto.getRandomValues(new Uint8Array(count));
}

function clampInt(val, min = 0, max = 10_000_000) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

function fallbackCallsign(syncCode) {
  const tail = typeof syncCode === 'string' && syncCode.length >= 4 ? syncCode.slice(-4) : '0000';
  return `Agent-${tail}`;
}

function sanitizeTheme(theme, fallback = 'cyber') {
  return typeof theme === 'string' && VALID_THEMES.has(theme) ? theme : fallback;
}

function formatProfileRow(row, dailyRows = []) {
  const dailyHistory = {};
  for (const d of dailyRows) {
    dailyHistory[d.date_key] = {
      dateKey: d.date_key,
      won: Boolean(d.won),
      shots: Number(d.shots),
      accuracy: Number(d.accuracy),
      maxCombo: Number(d.max_combo),
    };
  }
  return {
    version: 1,
    playerId: row.player_id,
    syncCode: row.sync_code,
    nickname: row.nickname ?? null,
    elo: Number(row.elo ?? INITIAL_ELO),
    gamesPlayed: Number(row.games_played ?? 0),
    wins: Number(row.wins ?? 0),
    onlineWins: Number(row.online_wins ?? 0),
    architectWins: Number(row.architect_wins ?? 0),
    totalShots: Number(row.total_shots ?? 0),
    totalHits: Number(row.total_hits ?? 0),
    bestCombo: Number(row.best_combo ?? 0),
    dailyStreak: Number(row.daily_streak ?? 0),
    lastDailyWonDate: row.last_daily_won_date ?? null,
    dailyHistory,
    selectedTheme: sanitizeTheme(row.selected_theme, 'cyber'),
  };
}

/**
 * Cloudflare D1 profile, unique nickname, Sync Code, and leaderboard repository.
 */
export function createD1ProfileStore(db) {
  async function loadDailyRows(playerId) {
    const res = await db
      .prepare(
        `SELECT date_key, won, shots, accuracy, max_combo
         FROM daily_scores
         WHERE player_id = ?
         ORDER BY date_key DESC
         LIMIT 60`,
      )
      .bind(playerId)
      .all();
    return res.results ?? [];
  }

  async function ensurePlayer(playerId) {
    const existing = await db.prepare('SELECT * FROM players WHERE player_id = ?').bind(playerId).first();
    if (existing) return existing;

    const now = Date.now();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const syncCode = generateSyncCode(randomBytes);
      try {
        await db
          .prepare(
            `INSERT INTO players (
              player_id, sync_code, elo, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(playerId, syncCode, INITIAL_ELO, now, now)
          .run();
        const created = await db.prepare('SELECT * FROM players WHERE player_id = ?').bind(playerId).first();
        if (created) return created;
      } catch {
        // Retry on rare sync_code collision or concurrent insert
        const race = await db.prepare('SELECT * FROM players WHERE player_id = ?').bind(playerId).first();
        if (race) return race;
      }
    }
    throw new Error('Failed to create player profile');
  }

  async function syncProfile(input) {
    if (!input || !isValidPlayerId(input.playerId)) {
      return { ok: false, status: 400, reason: 'invalid-player-id' };
    }
    const existing = await ensurePlayer(input.playerId);
    const now = Date.now();

    const gamesPlayed = Math.max(Number(existing.games_played ?? 0), clampInt(input.gamesPlayed));
    const wins = Math.max(Number(existing.wins ?? 0), clampInt(input.wins));
    const onlineWins = Math.max(Number(existing.online_wins ?? 0), clampInt(input.onlineWins));
    const architectWins = Math.max(Number(existing.architect_wins ?? 0), clampInt(input.architectWins));
    const totalShots = Math.max(Number(existing.total_shots ?? 0), clampInt(input.totalShots));
    const totalHits = Math.max(Number(existing.total_hits ?? 0), clampInt(input.totalHits));
    const bestCombo = Math.max(Number(existing.best_combo ?? 0), clampInt(input.bestCombo, 0, 20));
    const dailyStreak = Math.max(Number(existing.daily_streak ?? 0), clampInt(input.dailyStreak, 0, 3650));

    const prevDate = existing.last_daily_won_date ?? null;
    const inDate =
      typeof input.lastDailyWonDate === 'string' && DATE_KEY_PATTERN.test(input.lastDailyWonDate)
        ? input.lastDailyWonDate
        : null;
    const lastDailyWonDate = !prevDate ? inDate : !inDate ? prevDate : inDate > prevDate ? inDate : prevDate;
    const selectedTheme = sanitizeTheme(input.selectedTheme, existing.selected_theme ?? 'cyber');

    await db
      .prepare(
        `UPDATE players
         SET games_played = ?, wins = ?, online_wins = ?, architect_wins = ?,
             total_shots = ?, total_hits = ?, best_combo = ?, daily_streak = ?,
             last_daily_won_date = ?, selected_theme = ?, updated_at = ?
         WHERE player_id = ?`,
      )
      .bind(
        gamesPlayed,
        wins,
        onlineWins,
        architectWins,
        totalShots,
        totalHits,
        bestCombo,
        dailyStreak,
        lastDailyWonDate,
        selectedTheme,
        now,
        input.playerId,
      )
      .run();

    if (input.dailyHistory && typeof input.dailyHistory === 'object') {
      const entries = Object.entries(input.dailyHistory).slice(0, 60);
      for (const [dateKey, rec] of entries) {
        if (!DATE_KEY_PATTERN.test(dateKey) || !rec || typeof rec !== 'object') continue;
        const candidate = {
          won: rec.won ? 1 : 0,
          shots: clampInt(rec.shots, 1, 100),
          accuracy: clampInt(rec.accuracy, 0, 100),
          maxCombo: clampInt(rec.maxCombo, 0, 20),
        };
        const current = await db
          .prepare('SELECT won, shots, accuracy FROM daily_scores WHERE date_key = ? AND player_id = ?')
          .bind(dateKey, input.playerId)
          .first();
        if (isBetterDailyScore(candidate, current)) {
          await db
            .prepare(
              `INSERT INTO daily_scores (date_key, player_id, won, shots, accuracy, max_combo, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(date_key, player_id) DO UPDATE SET
                 won = excluded.won,
                 shots = excluded.shots,
                 accuracy = excluded.accuracy,
                 max_combo = excluded.max_combo,
                 updated_at = excluded.updated_at`,
            )
            .bind(
              dateKey,
              input.playerId,
              candidate.won,
              candidate.shots,
              candidate.accuracy,
              candidate.maxCombo,
              now,
            )
            .run();
        }
      }
    }

    const updated = await db.prepare('SELECT * FROM players WHERE player_id = ?').bind(input.playerId).first();
    const dailyRows = await loadDailyRows(input.playerId);
    return { ok: true, profile: formatProfileRow(updated, dailyRows) };
  }

  async function claimNickname(playerId, rawNickname) {
    if (!isValidPlayerId(playerId)) {
      return { ok: false, status: 400, reason: 'invalid-player-id' };
    }
    const validated = validateNickname(rawNickname);
    if (!validated.ok) {
      return { ok: false, status: 400, reason: validated.reason };
    }
    await ensurePlayer(playerId);

    const owner = await db
      .prepare('SELECT player_id FROM players WHERE nickname_lower = ?')
      .bind(validated.nicknameLower)
      .first();
    if (owner && owner.player_id !== playerId) {
      return { ok: false, status: 409, reason: 'nickname-taken' };
    }

    try {
      await db
        .prepare('UPDATE players SET nickname = ?, nickname_lower = ?, updated_at = ? WHERE player_id = ?')
        .bind(validated.nickname, validated.nicknameLower, Date.now(), playerId)
        .run();
    } catch {
      return { ok: false, status: 409, reason: 'nickname-taken' };
    }

    const updated = await db.prepare('SELECT * FROM players WHERE player_id = ?').bind(playerId).first();
    const dailyRows = await loadDailyRows(playerId);
    return { ok: true, profile: formatProfileRow(updated, dailyRows) };
  }

  async function linkBySyncCode(rawSyncCode) {
    const code = normalizeSyncCode(rawSyncCode);
    if (!isValidSyncCode(code)) {
      return { ok: false, status: 400, reason: 'sync-code-invalid' };
    }
    const row = await db.prepare('SELECT * FROM players WHERE sync_code = ?').bind(code).first();
    if (!row) {
      return { ok: false, status: 404, reason: 'sync-code-not-found' };
    }
    const dailyRows = await loadDailyRows(row.player_id);
    return { ok: true, profile: formatProfileRow(row, dailyRows) };
  }

  async function recordOnlineMatchElo(winnerId, loserId) {
    if (!isValidPlayerId(winnerId) || !isValidPlayerId(loserId) || winnerId === loserId) {
      return null;
    }
    const winnerRow = await ensurePlayer(winnerId);
    const loserRow = await ensurePlayer(loserId);
    const calc = computeEloUpdate(Number(winnerRow.elo ?? INITIAL_ELO), Number(loserRow.elo ?? INITIAL_ELO));
    const now = Date.now();

    await db.batch([
      db
        .prepare('UPDATE players SET elo = ?, updated_at = ? WHERE player_id = ?')
        .bind(calc.winnerAfter, now, winnerId),
      db
        .prepare('UPDATE players SET elo = ?, updated_at = ? WHERE player_id = ?')
        .bind(calc.loserAfter, now, loserId),
    ]);

    return {
      winner: {
        playerId: winnerId,
        before: calc.winnerBefore,
        after: calc.winnerAfter,
        delta: calc.winnerDelta,
      },
      loser: {
        playerId: loserId,
        before: calc.loserBefore,
        after: calc.loserAfter,
        delta: calc.loserDelta,
      },
    };
  }

  async function getPlayerCallsign(playerId) {
    if (!isValidPlayerId(playerId)) return null;
    const row = await db.prepare('SELECT nickname FROM players WHERE player_id = ?').bind(playerId).first();
    return row?.nickname ?? null;
  }

  async function getLeaderboard({ tab, dateKey, playerId }) {
    if (tab === 'daily') {
      const safeDate = typeof dateKey === 'string' && DATE_KEY_PATTERN.test(dateKey) ? dateKey : '';
      if (!safeDate) return { ok: false, status: 400, reason: 'invalid-date' };

      const topRes = await db
        .prepare(
          `SELECT d.player_id, d.shots, d.accuracy, d.max_combo, d.updated_at, p.nickname, p.sync_code, p.elo
           FROM daily_scores d
           JOIN players p ON p.player_id = d.player_id
           WHERE d.date_key = ? AND d.won = 1
           ORDER BY d.shots ASC, d.accuracy DESC, d.updated_at ASC
           LIMIT 20`,
        )
        .bind(safeDate)
        .all();

      const entries = (topRes.results ?? []).map((r, i) => ({
        rank: i + 1,
        nickname: r.nickname || fallbackCallsign(r.sync_code),
        shots: Number(r.shots),
        accuracy: Number(r.accuracy),
        maxCombo: Number(r.max_combo),
        elo: Number(r.elo ?? INITIAL_ELO),
        isSelf: Boolean(playerId && r.player_id === playerId),
      }));

      let selfEntry = entries.find((e) => e.isSelf) ?? null;
      if (!selfEntry && isValidPlayerId(playerId)) {
        const mine = await db
          .prepare(
            `SELECT d.shots, d.accuracy, d.max_combo, d.updated_at, p.nickname, p.sync_code, p.elo
             FROM daily_scores d
             JOIN players p ON p.player_id = d.player_id
             WHERE d.date_key = ? AND d.player_id = ? AND d.won = 1`,
          )
          .bind(safeDate, playerId)
          .first();
        if (mine) {
          const better = await db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM daily_scores
               WHERE date_key = ? AND won = 1 AND (
                 shots < ? OR (shots = ? AND accuracy > ?) OR (shots = ? AND accuracy = ? AND updated_at < ?)
               )`,
            )
            .bind(
              safeDate,
              mine.shots,
              mine.shots,
              mine.accuracy,
              mine.shots,
              mine.accuracy,
              mine.updated_at,
            )
            .first();
          selfEntry = {
            rank: Number(better?.cnt ?? 0) + 1,
            nickname: mine.nickname || fallbackCallsign(mine.sync_code),
            shots: Number(mine.shots),
            accuracy: Number(mine.accuracy),
            maxCombo: Number(mine.max_combo),
            elo: Number(mine.elo ?? INITIAL_ELO),
            isSelf: true,
          };
        }
      }

      return { ok: true, tab: 'daily', dateKey: safeDate, entries, selfEntry };
    }

    // Default: global ELO leaderboard
    const topRes = await db
      .prepare(
        `SELECT player_id, nickname, sync_code, elo, online_wins, wins, games_played
         FROM players
         WHERE nickname IS NOT NULL OR online_wins > 0 OR games_played > 0
         ORDER BY elo DESC, online_wins DESC, wins DESC, created_at ASC
         LIMIT 20`,
      )
      .all();

    const entries = (topRes.results ?? []).map((r, i) => ({
      rank: i + 1,
      nickname: r.nickname || fallbackCallsign(r.sync_code),
      elo: Number(r.elo ?? INITIAL_ELO),
      onlineWins: Number(r.online_wins ?? 0),
      wins: Number(r.wins ?? 0),
      isSelf: Boolean(playerId && r.player_id === playerId),
    }));

    let selfEntry = entries.find((e) => e.isSelf) ?? null;
    if (!selfEntry && isValidPlayerId(playerId)) {
      const mine = await db
        .prepare('SELECT nickname, sync_code, elo, online_wins, wins, created_at FROM players WHERE player_id = ?')
        .bind(playerId)
        .first();
      if (mine) {
        const better = await db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM players
             WHERE (nickname IS NOT NULL OR online_wins > 0 OR games_played > 0) AND (
               elo > ? OR (elo = ? AND online_wins > ?) OR (elo = ? AND online_wins = ? AND wins > ?)
             )`,
          )
          .bind(mine.elo, mine.elo, mine.online_wins, mine.elo, mine.online_wins, mine.wins)
          .first();
        selfEntry = {
          rank: Number(better?.cnt ?? 0) + 1,
          nickname: mine.nickname || fallbackCallsign(mine.sync_code),
          elo: Number(mine.elo ?? INITIAL_ELO),
          onlineWins: Number(mine.online_wins ?? 0),
          wins: Number(mine.wins ?? 0),
          isSelf: true,
        };
      }
    }

    return { ok: true, tab: 'elo', entries, selfEntry };
  }

  return {
    syncProfile,
    claimNickname,
    linkBySyncCode,
    recordOnlineMatchElo,
    getPlayerCallsign,
    getLeaderboard,
  };
}

/**
 * In-memory parity implementation of the D1 store for local Node dev (`pnpm dev` / `pnpm start`)
 * and Vitest integration tests.
 */
export function createMemoryProfileStore() {
  const players = new Map();
  const bySyncCode = new Map();
  const byNickLower = new Map();
  const dailyScores = new Map(); // `${dateKey}:${playerId}` -> row

  function ensurePlayer(playerId) {
    const existing = players.get(playerId);
    if (existing) return existing;
    let syncCode = generateSyncCode(randomBytes);
    while (bySyncCode.has(syncCode)) {
      syncCode = generateSyncCode(randomBytes);
    }
    const now = Date.now();
    const row = {
      player_id: playerId,
      sync_code: syncCode,
      nickname: null,
      nickname_lower: null,
      elo: INITIAL_ELO,
      games_played: 0,
      wins: 0,
      online_wins: 0,
      architect_wins: 0,
      total_shots: 0,
      total_hits: 0,
      best_combo: 0,
      daily_streak: 0,
      last_daily_won_date: null,
      selected_theme: 'cyber',
      created_at: now,
      updated_at: now,
    };
    players.set(playerId, row);
    bySyncCode.set(syncCode, playerId);
    return row;
  }

  function loadDailyRows(playerId) {
    const list = [];
    for (const d of dailyScores.values()) {
      if (d.player_id === playerId) list.push(d);
    }
    return list.sort((a, b) => (a.date_key < b.date_key ? 1 : -1)).slice(0, 60);
  }

  return {
    async syncProfile(input) {
      if (!input || !isValidPlayerId(input.playerId)) {
        return { ok: false, status: 400, reason: 'invalid-player-id' };
      }
      const row = ensurePlayer(input.playerId);
      const now = Date.now();
      row.games_played = Math.max(row.games_played, clampInt(input.gamesPlayed));
      row.wins = Math.max(row.wins, clampInt(input.wins));
      row.online_wins = Math.max(row.online_wins, clampInt(input.onlineWins));
      row.architect_wins = Math.max(row.architect_wins, clampInt(input.architectWins));
      row.total_shots = Math.max(row.total_shots, clampInt(input.totalShots));
      row.total_hits = Math.max(row.total_hits, clampInt(input.totalHits));
      row.best_combo = Math.max(row.best_combo, clampInt(input.bestCombo, 0, 20));
      row.daily_streak = Math.max(row.daily_streak, clampInt(input.dailyStreak, 0, 3650));
      const inDate =
        typeof input.lastDailyWonDate === 'string' && DATE_KEY_PATTERN.test(input.lastDailyWonDate)
          ? input.lastDailyWonDate
          : null;
      if (inDate && (!row.last_daily_won_date || inDate > row.last_daily_won_date)) {
        row.last_daily_won_date = inDate;
      }
      row.selected_theme = sanitizeTheme(input.selectedTheme, row.selected_theme);
      row.updated_at = now;

      if (input.dailyHistory && typeof input.dailyHistory === 'object') {
        for (const [dateKey, rec] of Object.entries(input.dailyHistory).slice(0, 60)) {
          if (!DATE_KEY_PATTERN.test(dateKey) || !rec || typeof rec !== 'object') continue;
          const k = `${dateKey}:${input.playerId}`;
          const candidate = {
            date_key: dateKey,
            player_id: input.playerId,
            won: rec.won ? 1 : 0,
            shots: clampInt(rec.shots, 1, 100),
            accuracy: clampInt(rec.accuracy, 0, 100),
            max_combo: clampInt(rec.maxCombo, 0, 20),
            updated_at: now,
          };
          if (isBetterDailyScore(candidate, dailyScores.get(k))) {
            dailyScores.set(k, candidate);
          }
        }
      }
      return { ok: true, profile: formatProfileRow(row, loadDailyRows(row.player_id)) };
    },

    async claimNickname(playerId, rawNickname) {
      if (!isValidPlayerId(playerId)) {
        return { ok: false, status: 400, reason: 'invalid-player-id' };
      }
      const validated = validateNickname(rawNickname);
      if (!validated.ok) {
        return { ok: false, status: 400, reason: validated.reason };
      }
      const row = ensurePlayer(playerId);
      const existingOwner = byNickLower.get(validated.nicknameLower);
      if (existingOwner && existingOwner !== playerId) {
        return { ok: false, status: 409, reason: 'nickname-taken' };
      }
      if (row.nickname_lower && byNickLower.get(row.nickname_lower) === playerId) {
        byNickLower.delete(row.nickname_lower);
      }
      row.nickname = validated.nickname;
      row.nickname_lower = validated.nicknameLower;
      row.updated_at = Date.now();
      byNickLower.set(validated.nicknameLower, playerId);
      return { ok: true, profile: formatProfileRow(row, loadDailyRows(playerId)) };
    },

    async linkBySyncCode(rawSyncCode) {
      const code = normalizeSyncCode(rawSyncCode);
      if (!isValidSyncCode(code)) {
        return { ok: false, status: 400, reason: 'sync-code-invalid' };
      }
      const pid = bySyncCode.get(code);
      if (!pid || !players.has(pid)) {
        return { ok: false, status: 404, reason: 'sync-code-not-found' };
      }
      const row = players.get(pid);
      return { ok: true, profile: formatProfileRow(row, loadDailyRows(pid)) };
    },

    async recordOnlineMatchElo(winnerId, loserId) {
      if (!isValidPlayerId(winnerId) || !isValidPlayerId(loserId) || winnerId === loserId) {
        return null;
      }
      const winnerRow = ensurePlayer(winnerId);
      const loserRow = ensurePlayer(loserId);
      const calc = computeEloUpdate(winnerRow.elo, loserRow.elo);
      winnerRow.elo = calc.winnerAfter;
      loserRow.elo = calc.loserAfter;
      winnerRow.updated_at = Date.now();
      loserRow.updated_at = Date.now();
      return {
        winner: { playerId: winnerId, before: calc.winnerBefore, after: calc.winnerAfter, delta: calc.winnerDelta },
        loser: { playerId: loserId, before: calc.loserBefore, after: calc.loserAfter, delta: calc.loserDelta },
      };
    },

    async getPlayerCallsign(playerId) {
      return players.get(playerId)?.nickname ?? null;
    },

    async getLeaderboard({ tab, dateKey, playerId }) {
      if (tab === 'daily') {
        const safeDate = typeof dateKey === 'string' && DATE_KEY_PATTERN.test(dateKey) ? dateKey : '';
        if (!safeDate) return { ok: false, status: 400, reason: 'invalid-date' };
        const rows = [];
        for (const d of dailyScores.values()) {
          if (d.date_key === safeDate && d.won === 1) {
            const p = players.get(d.player_id);
            if (p) rows.push({ d, p });
          }
        }
        rows.sort(
          (a, b) =>
            a.d.shots - b.d.shots ||
            b.d.accuracy - a.d.accuracy ||
            a.d.updated_at - b.d.updated_at,
        );
        const mapped = rows.map(({ d, p }, idx) => ({
          rank: idx + 1,
          nickname: p.nickname || fallbackCallsign(p.sync_code),
          shots: d.shots,
          accuracy: d.accuracy,
          maxCombo: d.max_combo,
          elo: p.elo,
          isSelf: Boolean(playerId && p.player_id === playerId),
        }));
        const entries = mapped.slice(0, 20);
        const selfEntry = mapped.find((e) => e.isSelf) ?? null;
        return { ok: true, tab: 'daily', dateKey: safeDate, entries, selfEntry };
      }

      const rows = Array.from(players.values())
        .filter((p) => p.nickname !== null || p.online_wins > 0 || p.games_played > 0)
        .sort((a, b) => b.elo - a.elo || b.online_wins - a.online_wins || b.wins - a.wins || a.created_at - b.created_at);
      const mapped = rows.map((p, idx) => ({
        rank: idx + 1,
        nickname: p.nickname || fallbackCallsign(p.sync_code),
        elo: p.elo,
        onlineWins: p.online_wins,
        wins: p.wins,
        isSelf: Boolean(playerId && p.player_id === playerId),
      }));
      const entries = mapped.slice(0, 20);
      const selfEntry = mapped.find((e) => e.isSelf) ?? null;
      return { ok: true, tab: 'elo', entries, selfEntry };
    },
  };
}
