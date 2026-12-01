export const identityTokenBrokerMigration = `
CREATE TABLE IF NOT EXISTS api_tokens(
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '默认个人 Token',
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_encrypted TEXT NOT NULL,
  scopes_json TEXT NOT NULL DEFAULT '["skillhub:read"]',
  expires_at TEXT,
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY(user_id) REFERENCES accounts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user_active ON api_tokens(user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash);

CREATE TABLE IF NOT EXISTS user_service_bindings(
  user_id TEXT NOT NULL,
  service_key TEXT NOT NULL,
  external_user_id TEXT,
  role_or_level TEXT,
  encrypted_secret TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, service_key),
  FOREIGN KEY(user_id) REFERENCES accounts(id) ON DELETE CASCADE
);
`;
