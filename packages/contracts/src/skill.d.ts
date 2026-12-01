/** 发布类型只表示面向用户的可见级别，不是工作流状态。 */
export type ReleaseType = 'beta' | 'stable';
export type TestRunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'cancelled';
export interface Skill {
    id: string;
    key: string;
    name: string;
    description: string;
    tags: string[];
    ownerRef: string | null;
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
