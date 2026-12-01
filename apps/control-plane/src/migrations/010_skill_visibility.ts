export const skillVisibilityMigration = `
ALTER TABLE skills ADD COLUMN visibility TEXT NOT NULL DEFAULT 'all';
ALTER TABLE skills ADD COLUMN allowed_user_ids_json TEXT NOT NULL DEFAULT '[]';
`;

export const accountPermissionsMigration = `
ALTER TABLE accounts ADD COLUMN can_submit INTEGER NOT NULL DEFAULT 1;
`;
