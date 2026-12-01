export const versionApprovalMigration = `
ALTER TABLE skill_versions ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'pending' CHECK(approval_status IN ('pending','approved','rejected'));
ALTER TABLE skill_versions ADD COLUMN review_note TEXT;
ALTER TABLE skill_versions ADD COLUMN reviewed_at TEXT;
ALTER TABLE skill_versions ADD COLUMN reviewed_by TEXT;
UPDATE skill_versions
SET approval_status = 'approved', reviewed_at = created_at
WHERE skill_id IN (SELECT id FROM skills WHERE approval_status = 'approved');
`;
