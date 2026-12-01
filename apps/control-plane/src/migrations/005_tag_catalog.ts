export const tagCatalogMigration = `
CREATE TABLE IF NOT EXISTS tag_catalog(
  name TEXT PRIMARY KEY COLLATE NOCASE,
  created_at TEXT NOT NULL
);
`;
