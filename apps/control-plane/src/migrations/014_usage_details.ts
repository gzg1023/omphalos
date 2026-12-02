export const usageDetailsMigration = `
ALTER TABLE usage_events ADD COLUMN client_name TEXT NOT NULL DEFAULT '';
ALTER TABLE usage_events ADD COLUMN payload_bytes INTEGER NOT NULL DEFAULT 0;
`;
