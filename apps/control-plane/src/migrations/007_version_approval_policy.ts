export const versionApprovalPolicyMigration = `
CREATE TABLE IF NOT EXISTS platform_settings(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO platform_settings(key,value,updated_at)
VALUES('admin_version_approval_required','true',datetime('now'));
`;
