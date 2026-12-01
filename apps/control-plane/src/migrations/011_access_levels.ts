export const skillMinLevelMigration = `
ALTER TABLE skills ADD COLUMN min_level INTEGER NOT NULL DEFAULT 0;
UPDATE skills SET min_level = 3 WHERE visibility = 'restricted';
`;

export const accountAccessLevelsMigration = `
ALTER TABLE accounts ADD COLUMN access_level INTEGER NOT NULL DEFAULT 1;
UPDATE accounts SET access_level = 3 WHERE role = 'admin';
UPDATE accounts SET access_level = 2 WHERE role = 'member' AND COALESCE(can_submit, 1) != 0;
UPDATE accounts SET access_level = 1 WHERE role = 'member' AND COALESCE(can_submit, 1) = 0;
CREATE TABLE IF NOT EXISTS access_level_rules (
  level INTEGER PRIMARY KEY CHECK (level IN (1, 2, 3)),
  name TEXT NOT NULL,
  can_submit INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
`;
