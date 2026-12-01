export const catalogMigration = `
ALTER TABLE skills ADD COLUMN source TEXT NOT NULL DEFAULT 'enterprise' CHECK(source IN ('enterprise','community'));
ALTER TABLE skills ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'pending' CHECK(approval_status IN ('pending','approved'));
UPDATE skills SET approval_status='approved' WHERE EXISTS (
  SELECT 1 FROM skill_versions v JOIN releases r ON r.version_id=v.id
  WHERE v.skill_id=skills.id AND r.type='stable'
);
`;
