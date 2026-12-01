-- Omphalos 首版：元数据在 SQLite（WAL），不可变包与运行产物在文件仓库。
CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT NOT NULL,
  tags_json TEXT NOT NULL, owner_ref TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS skill_versions (
  id TEXT PRIMARY KEY, skill_id TEXT NOT NULL REFERENCES skills(id), version TEXT NOT NULL,
  package_hash TEXT NOT NULL, package_path TEXT NOT NULL, changelog TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, test_config_json TEXT,
  UNIQUE(skill_id, version), UNIQUE(package_path)
);
CREATE TABLE IF NOT EXISTS releases (
  id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES skill_versions(id), type TEXT NOT NULL CHECK(type IN ('beta','stable')),
  note TEXT NOT NULL, actor_ref TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(version_id, type)
);
CREATE TABLE IF NOT EXISTS test_runs (
  id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES skill_versions(id), package_hash TEXT NOT NULL,
  config_hash TEXT NOT NULL, runtime TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('queued','running','passed','failed','cancelled')),
  input_json TEXT NOT NULL, checks_json TEXT NOT NULL, exit_code INTEGER, output TEXT NOT NULL DEFAULT '',
  artifact_ref TEXT, started_at TEXT, finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_releases_version_type ON releases(version_id, type, created_at);
CREATE INDEX IF NOT EXISTS idx_test_runs_version ON test_runs(version_id, started_at DESC);
