export const accountRemovalMigration = `
ALTER TABLE accounts ADD COLUMN removed_at TEXT;
`;
