/** 发布类型只表示面向用户的可见级别，不是工作流状态。 */
export type ReleaseType = 'beta' | 'stable';
export type ApprovalStatus = 'pending' | 'approved';
export type VersionApprovalStatus = 'pending' | 'approved' | 'rejected';
export type SkillSource = 'enterprise' | 'community';
export type AccessLevel = 1 | 2 | 3;
export type SkillMinLevel = 0 | 1 | 2 | 3;
export interface AccessLevelRule {
  level: AccessLevel;
  name: string;
  canSubmit: boolean;
}
export type TestRunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';

export interface Skill {
  id: string;
  key: string;
  name: string;
  description: string;
  collection: string;
  tags: string[];
  source: SkillSource;
  minLevel: SkillMinLevel;
  approvalStatus: ApprovalStatus;
  ownerRef: string | null;
  downloadCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SkillVersion {
  id: string;
  skillId: string;
  version: string;
  packageHash: string;
  packagePath: string;
  changelog: string;
  createdBy: string;
  approvalStatus: VersionApprovalStatus;
  reviewNote: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  createdAt: string;
}

export interface ReleaseRecord {
  id: string;
  versionId: string;
  type: ReleaseType;
  note: string;
  actorRef: string;
  createdAt: string;
}

export interface SkillTestRun {
  id: string;
  skillVersionId: string;
  packageHash: string;
  configHash: string;
  runtime: string;
  status: TestRunStatus;
  inputSnapshot: string[];
  checksSnapshot: TestChecks;
  exitCode: number | null;
  output: string;
  artifactRef: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface TestChecks {
  timeoutSeconds: number;
  requiredFiles: string[];
  jsonFiles: string[];
}

export interface TestConfig {
  inputs: string[];
  checks: TestChecks;
}

/** API 返回的版本视图。 */
export interface VersionView extends Omit<SkillVersion, 'packagePath'> {
  createdByName: string;
}

export interface SkillView extends Skill {
  versions: VersionView[];
  defaultVersion: string | null;
  pendingVersion: string | null;
  latestVersion: string | null;
}

export interface PendingVersionReview {
  skillKey: string;
  skillName: string;
  skillSource: SkillSource;
  skillCollection: string;
  skillTags: string[];
  skillPublished: boolean;
  liveVersion: string | null;
  baseVersion: string | null;
  version: VersionView;
}

export type FileDiffStatus = 'added' | 'modified' | 'removed' | 'unchanged';

export interface FileDiffEntry {
  path: string;
  status: FileDiffStatus;
  oldSize: number | null;
  newSize: number | null;
  previewable: boolean;
  oldContent?: string;
  newContent?: string;
}

export interface VersionDiffResult {
  skillKey: string;
  fromVersion: string | null;
  toVersion: string;
  summary: { added: number; modified: number; removed: number; unchanged: number };
  files: FileDiffEntry[];
}
