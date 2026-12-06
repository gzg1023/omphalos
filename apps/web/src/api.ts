import type { SkillEvaluation, AccessLevel, AccessLevelRule, PendingVersionReview, PersonalTokenView, ServiceBindingSummary, Skill, SkillMinLevel, SkillSource, SkillView, StorageStatsView, UpdateStoragePathResult, UsageEventKind, UsageStatsResponse, VersionDiffResult, VersionView } from '@omphalos/contracts';
import { demoApi } from './lib/demo-api';

export interface AdminProfile { id: string; username: string; name: string; role: 'admin' | 'member'; accessLevel: AccessLevel; accessLevelName: string; canSubmit: boolean }
export interface AccountSummary { id: string; username: string; name: string; role: 'member'; accessLevel: AccessLevel; accessLevelName: string; canSubmit: boolean; createdAt: string }

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? response.statusText);
  }
  return (await response.json()) as T;
}

const skillPath = (key: string): string => `/api/admin/skills/${encodeURIComponent(key)}`;

const liveApi = {
  authStatus: (): Promise<{ setupRequired: boolean; profile: AdminProfile | null }> => request('/api/auth/status'),
  setupAdmin: (name: string, password: string): Promise<{ profile: AdminProfile }> => request('/api/auth/setup', { method: 'POST', body: JSON.stringify({ name, password }) }),
  login: (username: string, password: string): Promise<{ profile: AdminProfile }> => request('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  logout: (): Promise<{ ok: boolean }> => request('/api/auth/logout', { method: 'POST' }),
  updateProfile: (currentPassword: string, name: string, newPassword?: string): Promise<AdminProfile> => request('/api/auth/profile', { method: 'PUT', body: JSON.stringify({ currentPassword, name, newPassword }) }),
  myToken: (): Promise<PersonalTokenView> => request('/api/auth/token'),
  rotateMyToken: (): Promise<PersonalTokenView> => request('/api/auth/token/rotate', { method: 'POST' }),
  myBindings: (): Promise<ServiceBindingSummary[]> => request('/api/auth/bindings'),
  listAccounts: (): Promise<AccountSummary[]> => request('/api/admin/accounts'),
  listPublicTags: (): Promise<string[]> => request('/api/tags'),
  listTags: (): Promise<string[]> => request('/api/admin/tags'),
  createTag: (name: string): Promise<{ name: string }> => request('/api/admin/tags', { method: 'POST', body: JSON.stringify({ name }) }),
  renameTag: (oldName: string, name: string): Promise<{ name: string }> => request(`/api/admin/tags/${encodeURIComponent(oldName)}`, { method: 'PUT', body: JSON.stringify({ name }) }),
  deleteTag: (name: string): Promise<{ ok: boolean }> => request(`/api/admin/tags/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  listPublicCollections: (): Promise<string[]> => request('/api/collections'),
  listCollections: (): Promise<string[]> => request('/api/admin/collections'),
  createCollection: (name: string): Promise<{ name: string }> => request('/api/admin/collections', { method: 'POST', body: JSON.stringify({ name }) }),
  renameCollection: (oldName: string, name: string): Promise<{ name: string }> => request(`/api/admin/collections/${encodeURIComponent(oldName)}`, { method: 'PUT', body: JSON.stringify({ name }) }),
  deleteCollection: (name: string): Promise<{ ok: boolean }> => request(`/api/admin/collections/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  publicApprovalSettings: (): Promise<{ minorVersionApprovalRequired: boolean; adminVersionApprovalRequired: boolean }> => request('/api/settings/version-approval'),
  versionApprovalSettings: (): Promise<{ minorVersionApprovalRequired: boolean; adminVersionApprovalRequired: boolean }> => request('/api/admin/settings/version-approval'),
  storageSettings: (): Promise<StorageStatsView> => request('/api/admin/settings/storage'),
  pickStorageDir: (): Promise<{ cancelled: boolean; path: string | null }> =>
    request('/api/admin/settings/storage/pick', { method: 'POST' }),
  updateStoragePath: (path: string, migrate: boolean): Promise<UpdateStoragePathResult> => request('/api/admin/settings/storage', { method: 'PUT', body: JSON.stringify({ path, migrate }) }),
  updateVersionApprovalSettings: (minorVersionApprovalRequired: boolean): Promise<{ minorVersionApprovalRequired: boolean; adminVersionApprovalRequired: boolean }> => request('/api/admin/settings/version-approval', { method: 'PUT', body: JSON.stringify({ minorVersionApprovalRequired }) }),
  listPublicLevels: (): Promise<AccessLevelRule[]> => request('/api/levels'),
  listLevelRules: (): Promise<AccessLevelRule[]> => request('/api/admin/levels'),
  updateLevelRules: (rules: AccessLevelRule[]): Promise<AccessLevelRule[]> => request('/api/admin/levels', { method: 'PUT', body: JSON.stringify({ rules }) }),
  createAccount: (input: { username: string; name: string; password: string; accessLevel: AccessLevel }): Promise<AccountSummary> => request('/api/admin/accounts', { method: 'POST', body: JSON.stringify(input) }),
  updateAccountLevel: (id: string, accessLevel: AccessLevel): Promise<AccountSummary> => request(`/api/admin/accounts/${encodeURIComponent(id)}/level`, { method: 'PUT', body: JSON.stringify({ accessLevel }) }),
  resetAccountPassword: (id: string, password: string): Promise<{ ok: boolean }> => request(`/api/admin/accounts/${encodeURIComponent(id)}/reset-password`, { method: 'POST', body: JSON.stringify({ password }) }),
  resetAccountToken: (id: string): Promise<{ prefix: string; createdAt: string }> => request(`/api/admin/accounts/${encodeURIComponent(id)}/reset-token`, { method: 'POST' }),
  removeAccount: (id: string): Promise<{ ok: boolean }> => request(`/api/admin/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listSkills: (query: string): Promise<SkillView[]> => request(`/api/skills?q=${encodeURIComponent(query)}`),
  listMySkills: (query = ''): Promise<SkillView[]> => request(`/api/my/skills?q=${encodeURIComponent(query)}`),
  submitSkill: (file: File, tags: string[], collection?: string): Promise<{ key: string; version: string; created: boolean; packageHash: string }> => {
    const form = new FormData();
    form.append('file', file, file.name);
    if (collection?.trim()) form.append('collection', collection.trim());
    if (tags.length) form.append('tags', JSON.stringify(tags));
    return request('/api/skills/submit', { method: 'POST', body: form });
  },
  submitSkillDirectory: (files: Array<{ file: File; path: string }>, tags: string[], collection?: string): Promise<Array<{ key: string; version: string; created: boolean; packageHash: string }>> => {
    const form = new FormData();
    const manifest = files.map((entry, index) => {
      const field = `file_${index}`;
      form.append(field, entry.file, entry.file.name);
      return { field, path: entry.path };
    });
    form.append('manifest', JSON.stringify(manifest));
    if (collection?.trim()) form.append('collection', collection.trim());
    if (tags.length) form.append('tags', JSON.stringify(tags));
    return request('/api/skills/submit-directory', { method: 'POST', body: form });
  },
  listAdminSkills: (query = ''): Promise<SkillView[]> => request(`/api/admin/skills?q=${encodeURIComponent(query)}`),
  listPendingReviews: (): Promise<PendingVersionReview[]> => request('/api/admin/reviews/pending'),
  getSkill: (key: string): Promise<SkillView> => request(`/api/skills/${encodeURIComponent(key)}`),
  getAdminSkill: (key: string): Promise<SkillView> => request(`/api/admin/skills/${encodeURIComponent(key)}`),
  diffVersions: (key: string, to: string, from?: string | null): Promise<VersionDiffResult> => {
    const params = new URLSearchParams({ to });
    if (from !== undefined) params.set('from', from ?? '');
    return request(`/api/skills/${encodeURIComponent(key)}/diff?${params}`);
  },
  getEvaluation: (key: string, version: string): Promise<SkillEvaluation | null> => request(`/api/skills/${encodeURIComponent(key)}/versions/${encodeURIComponent(version)}/evaluation`),
  evaluateSkill: (key: string, version: string): Promise<SkillEvaluation> => request(`/api/admin/skills/${encodeURIComponent(key)}/versions/${encodeURIComponent(version)}/evaluation`, { method: 'POST' }),
  listPackageFiles: (key: string, version: string): Promise<Array<{ path: string; size: number; previewable: boolean }>> => request(`/api/skills/${encodeURIComponent(key)}/versions/${encodeURIComponent(version)}/files`),
  listAdminPackageFiles: (key: string, version: string): Promise<Array<{ path: string; size: number; previewable: boolean }>> => request(`/api/admin/skills/${encodeURIComponent(key)}/versions/${encodeURIComponent(version)}/files`),
  readPackageFile: (key: string, version: string, file: string): Promise<{ path: string; content: string }> => request(`/api/skills/${encodeURIComponent(key)}/versions/${encodeURIComponent(version)}/file?path=${encodeURIComponent(file)}`),
  readAdminPackageFile: (key: string, version: string, file: string): Promise<{ path: string; content: string }> => request(`/api/admin/skills/${encodeURIComponent(key)}/versions/${encodeURIComponent(version)}/file?path=${encodeURIComponent(file)}`),
  packageRawUrl: (key: string, version: string, file: string): string => `/api/skills/${encodeURIComponent(key)}/versions/${encodeURIComponent(version)}/raw?path=${encodeURIComponent(file)}`,
  adminPackageRawUrl: (key: string, version: string, file: string): string => `/api/admin/skills/${encodeURIComponent(key)}/versions/${encodeURIComponent(version)}/raw?path=${encodeURIComponent(file)}`,
  importZipBatch: (files: File[], tags: string[], source: SkillSource, collection?: string): Promise<Array<{ key: string; version: string; created: boolean; packageHash: string; approvalStatus: 'pending' | 'approved' }>> => {
    const form = new FormData();
    for (const file of files) form.append('files', file, file.name);
    form.append('tags', JSON.stringify(tags));
    form.append('source', source);
    if (collection?.trim()) form.append('collection', collection.trim());
    return request('/api/admin/import', { method: 'POST', body: form });
  },
  importSkillDirectory: (files: File[], tags: string[], source: SkillSource, collection?: string): Promise<Array<{ key: string; version: string; created: boolean; packageHash: string; approvalStatus: 'pending' | 'approved' }>> => {
    const form = new FormData();
    const manifest = files.map((file, index) => {
      const field = `file_${index}`;
      form.append(field, file, file.name);
      return { field, path: file.webkitRelativePath || file.name };
    });
    form.append('manifest', JSON.stringify(manifest));
    form.append('tags', JSON.stringify(tags));
    form.append('source', source);
    if (collection?.trim()) form.append('collection', collection.trim());
    return request('/api/admin/import-directory', { method: 'POST', body: form });
  },
  createSkill: (input: { name: string; description?: string; collection?: string; tags: string[]; source: SkillSource; minLevel?: SkillMinLevel }): Promise<Skill> =>
    request('/api/admin/skills', { method: 'POST', body: JSON.stringify(input) }),
  updateSkill: (key: string, input: { description?: string; collection?: string; tags?: string[]; source?: SkillSource; minLevel?: SkillMinLevel }): Promise<Skill> =>
    request(skillPath(key), { method: 'PUT', body: JSON.stringify(input) }),
  deleteSkill: (key: string): Promise<{ ok: boolean }> => request(skillPath(key), { method: 'DELETE' }),
  createVersion: (key: string, input: { version?: string; changelog?: string; baseVersion?: string; files: Array<{ path: string; contentBase64: string }>; removeFiles?: string[] }): Promise<VersionView & { approvalStatus: 'pending' | 'approved' }> =>
    request(`/api/skills/${encodeURIComponent(key)}/versions`, { method: 'POST', body: JSON.stringify(input) }),
  listEditablePackageFiles: (key: string, version: string): Promise<Array<{ path: string; size: number; previewable: boolean }>> => request(`/api/skills/${encodeURIComponent(key)}/versions/${encodeURIComponent(version)}/editor-files`),
  readEditablePackageFile: (key: string, version: string, file: string): Promise<{ path: string; content: string }> => request(`/api/skills/${encodeURIComponent(key)}/versions/${encodeURIComponent(version)}/editor-file?path=${encodeURIComponent(file)}`),
  inspectPackage: (file: File): Promise<{ name: string | null; description: string | null; skillMd: string; fileCount: number }> => {
    const form = new FormData();
    form.append('file', file, file.name);
    return request('/api/admin/inspect-package', { method: 'POST', body: form });
  },
  uploadSkillVersionArchive: (key: string, file: File, input: { version?: string; baseVersion?: string; changelog?: string; skillMdOverride?: string }): Promise<VersionView & { approvalStatus: 'pending' | 'approved' }> => {
    const form = new FormData();
    form.append('file', file, file.name);
    if (input.version?.trim()) form.append('version', input.version.trim());
    if (input.baseVersion?.trim()) form.append('baseVersion', input.baseVersion.trim());
    if (input.changelog?.trim()) form.append('changelog', input.changelog.trim());
    if (input.skillMdOverride !== undefined) form.append('skillMdOverride', input.skillMdOverride);
    return request(`/api/skills/${encodeURIComponent(key)}/versions/zip`, { method: 'POST', body: form });
  },
  uploadSkillVersionDirectory: (key: string, files: Array<{ file: File; path: string }>, input: { version?: string; baseVersion?: string; changelog?: string }): Promise<VersionView & { approvalStatus: 'pending' | 'approved' }> => {
    const form = new FormData();
    const manifest = files.map((entry, index) => {
      const field = `file_${index}`;
      form.append(field, entry.file, entry.file.name);
      return { field, path: entry.path };
    });
    form.append('manifest', JSON.stringify(manifest));
    if (input.version?.trim()) form.append('version', input.version.trim());
    if (input.baseVersion?.trim()) form.append('baseVersion', input.baseVersion.trim());
    if (input.changelog?.trim()) form.append('changelog', input.changelog.trim());
    return request(`/api/skills/${encodeURIComponent(key)}/versions/directory`, { method: 'POST', body: form });
  },
  previewVersionDiffArchive: (key: string, file: File, baseVersion?: string | null): Promise<VersionDiffResult> => {
    const form = new FormData();
    form.append('file', file, file.name);
    if (baseVersion) form.append('baseVersion', baseVersion);
    return request(`/api/skills/${encodeURIComponent(key)}/versions/preview-diff`, { method: 'POST', body: form });
  },
  previewVersionDiffDirectory: (key: string, files: Array<{ file: File; path: string }>, baseVersion?: string | null): Promise<VersionDiffResult> => {
    const form = new FormData();
    const manifest = files.map((entry, index) => {
      const field = `file_${index}`;
      form.append(field, entry.file, entry.file.name);
      return { field, path: entry.path };
    });
    form.append('manifest', JSON.stringify(manifest));
    if (baseVersion) form.append('baseVersion', baseVersion);
    return request(`/api/skills/${encodeURIComponent(key)}/versions/preview-diff`, { method: 'POST', body: form });
  },
  previewVersionDiffJson: (key: string, input: { baseVersion?: string | null; files: Array<{ path: string; contentBase64: string }>; removeFiles?: string[] }): Promise<VersionDiffResult> =>
    request(`/api/skills/${encodeURIComponent(key)}/versions/preview-diff`, { method: 'POST', body: JSON.stringify(input) }),
  downloadUrl: (key: string, version?: string): string =>
    `/api/download/${encodeURIComponent(key)}${version ? `?version=${encodeURIComponent(version)}` : ''}`,
  approveSkill: (key: string): Promise<Skill> => request(`${skillPath(key)}/approve`, { method: 'POST' }),
  approveVersion: (key: string, version: string, note?: string, targetVersion?: string): Promise<SkillView> =>
    request(`${skillPath(key)}/versions/${encodeURIComponent(version)}/approve`, { method: 'POST', body: JSON.stringify({ note, targetVersion }) }),
  rejectVersion: (key: string, version: string, note: string): Promise<SkillView> =>
    request(`${skillPath(key)}/versions/${encodeURIComponent(version)}/reject`, { method: 'POST', body: JSON.stringify({ note }) }),
  unpublishSkill: (key: string): Promise<Skill> => request(`${skillPath(key)}/unpublish`, { method: 'POST' }),
  getAdminUsage: (params: { limit?: number; offset?: number; kind?: UsageEventKind; skillKey?: string } = {}): Promise<UsageStatsResponse> => {
    const qs = new URLSearchParams();
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    if (params.kind) qs.set('kind', params.kind);
    if (params.skillKey) qs.set('skillKey', params.skillKey);
    const suffix = qs.toString();
    return request(`/api/admin/usage${suffix ? `?${suffix}` : ''}`);
  },
};

export const api: typeof liveApi = import.meta.env.VITE_DEMO_MODE === 'true' ? demoApi : liveApi;

export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export function splitList(value: string): string[] {
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}
