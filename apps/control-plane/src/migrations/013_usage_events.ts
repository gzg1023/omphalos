export const usageEventsMigration = `
CREATE TABLE IF NOT EXISTS usage_events(
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  account_id TEXT,
  account_name TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  skill_key TEXT,
  version TEXT,
  status TEXT NOT NULL DEFAULT 'ok',
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_usage_events_created ON usage_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_events_skill ON usage_events(skill_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_events_account ON usage_events(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_events_kind ON usage_events(kind, created_at DESC);
`;
