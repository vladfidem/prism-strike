-- PRISM STRIKE Cloudflare D1 schema (v1)
-- Players table: stores cloud profile, unique case-insensitive nickname, sync code, and ELO rating.

CREATE TABLE IF NOT EXISTS players (
  player_id TEXT PRIMARY KEY,
  sync_code TEXT NOT NULL UNIQUE,
  nickname TEXT,
  nickname_lower TEXT UNIQUE,
  elo INTEGER NOT NULL DEFAULT 1000,
  games_played INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  online_wins INTEGER NOT NULL DEFAULT 0,
  architect_wins INTEGER NOT NULL DEFAULT 0,
  total_shots INTEGER NOT NULL DEFAULT 0,
  total_hits INTEGER NOT NULL DEFAULT 0,
  best_combo INTEGER NOT NULL DEFAULT 0,
  daily_streak INTEGER NOT NULL DEFAULT 0,
  last_daily_won_date TEXT,
  selected_theme TEXT NOT NULL DEFAULT 'cyber',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_players_elo
  ON players (elo DESC, online_wins DESC, wins DESC);

-- Daily Prism leaderboard scores (best run per player per YYYY-MM-DD)
CREATE TABLE IF NOT EXISTS daily_scores (
  date_key TEXT NOT NULL,
  player_id TEXT NOT NULL,
  won INTEGER NOT NULL,
  shots INTEGER NOT NULL,
  accuracy INTEGER NOT NULL,
  max_combo INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (date_key, player_id),
  FOREIGN KEY (player_id) REFERENCES players(player_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_daily_rank
  ON daily_scores (date_key, won DESC, shots ASC, accuracy DESC, updated_at ASC);
