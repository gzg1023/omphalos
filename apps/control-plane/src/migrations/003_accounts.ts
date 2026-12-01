export const accountsMigration = `
CREATE TABLE IF NOT EXISTS accounts(
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','member')),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO accounts(id,username,display_name,role,password_hash,password_salt,created_at,updated_at)
SELECT 'admin',username,display_name,'admin',password_hash,password_salt,updated_at,updated_at
FROM admin_account WHERE id=1;
ALTER TABLE auth_sessions ADD COLUMN account_id TEXT REFERENCES accounts(id);
UPDATE auth_sessions SET account_id='admin' WHERE account_id IS NULL;
DROP TABLE IF EXISTS access_tokens;
DROP TABLE IF EXISTS admin_account;
`;
