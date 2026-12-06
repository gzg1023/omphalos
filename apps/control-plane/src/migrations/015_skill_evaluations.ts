export const skillEvaluationsMigration = `
CREATE TABLE skill_evaluations (
  version_id TEXT PRIMARY KEY REFERENCES skill_versions(id) ON DELETE CASCADE,
  package_hash TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);`;
