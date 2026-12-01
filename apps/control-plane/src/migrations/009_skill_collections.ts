export const skillCollectionsMigration = `
ALTER TABLE skills ADD COLUMN collection TEXT NOT NULL DEFAULT '通用';
CREATE TABLE IF NOT EXISTS collection_catalog(
  name TEXT PRIMARY KEY COLLATE NOCASE,
  created_at TEXT NOT NULL
);
`;
