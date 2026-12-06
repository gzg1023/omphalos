import { randomUUID, createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AccessLevel, FileDiffEntry, PendingVersionReview, ReleaseRecord, ReleaseType, Skill, SkillMinLevel, SkillTestRun, SkillVersion, SkillView, TestChecks, TestConfig, TestRunStatus, VersionApprovalStatus, VersionDiffResult, VersionView } from '@omphalos/contracts';
import type { SkillEvaluation, StorageStatsView } from '@omphalos/contracts';
import { skillEvaluationsMigration } from '../../migrations/015_skill_evaluations.js';
import { evaluateWithCodex } from './evaluation.js';
import { initialMigration } from '../../migrations/001_skill_registry.js';
import { catalogMigration } from '../../migrations/002_catalog_auth.js';
import { tagCatalogMigration } from '../../migrations/005_tag_catalog.js';
import { skillDownloadCountMigration } from '../../migrations/006_skill_download_count.js';
import { versionApprovalPolicyMigration } from '../../migrations/007_version_approval_policy.js';
import { versionApprovalMigration } from '../../migrations/008_version_approval.js';
import { skillCollectionsMigration } from '../../migrations/009_skill_collections.js';
import { skillVisibilityMigration } from '../../migrations/010_skill_visibility.js';
import { skillMinLevelMigration } from '../../migrations/011_access_levels.js';
import { PackageFile, ValidPackage, ValidationError, packageFromJson, packageFromSkillUpload, packageFromZip, sha256, validateFiles } from './package-validator.js';
import type { SkillRuntimePort } from './skill.ports.js';
import { unzipSync } from 'fflate';

type Row = Record<string, unknown>;
export const DEFAULT_COLLECTION = '通用';
export interface ServiceOptions { root: string; runtime: SkillRuntimePort }
export class DomainError extends Error { constructor(message: string, public readonly statusCode = 400) { super(message); } }

const now = (): string => new Date().toISOString();
const id = (): string => randomUUID();
const asString = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || value.trim() === '') throw new DomainError(`${field} 为必填项。`);
  return value.trim();
};
const optionalString = (value: unknown, field: string): string => {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new DomainError(`${field} 必须是字符串。`);
  return value.trim();
};
const normalizeCollection = (value: unknown): string => {
  if (value === undefined || value === null) return DEFAULT_COLLECTION;
  if (typeof value !== 'string') throw new DomainError('合集必须是字符串。');
  const trimmed = value.trim();
  if (!trimmed) return DEFAULT_COLLECTION;
  if (Array.from(trimmed).length > 50) throw new DomainError('合集名称不能超过 50 个字符。');
  return trimmed;
};
const stringList = (value: unknown, field: string): string[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw new DomainError(`${field} 必须是字符串列表。`);
  return value.map((item) => item.trim()).filter(Boolean);
};
const safeKey = (value: string): string => {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(value)) throw new DomainError('key 只能使用 2–63 位小写字母、数字和连字符。');
  return value;
};
const safeVersion = (value: string): string => {
  if (typeof value !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(value)) throw new DomainError('版本号需使用三位语义化格式，例如 1.0.0 或 1.0.1。');
  return value;
};
const safeStoredVersion = (value: string): string => {
  if (typeof value !== 'string' || !/^\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?$/.test(value)) throw new DomainError('版本号格式无效。');
  return value;
};
function parseSemver(value: string): [number, number, number] | null {
  const match = value.trim().match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:[-+][0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}
function compareSemverDesc(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa && pb) {
    if (pb[0] !== pa[0]) return pb[0] - pa[0];
    if (pb[1] !== pa[1]) return pb[1] - pa[1];
    if (pb[2] !== pa[2]) return pb[2] - pa[2];
  }
  return b.localeCompare(a, undefined, { numeric: true });
}
const redact = (text: string): string => text.replace(/\b(token|secret|password|cookie|authorization|api[_-]?key)\s*[:=]\s*[^\s]+/gi, '$1=[已脱敏]');
const canonical = (value: unknown): string => JSON.stringify(value);
const configHash = (config: TestConfig): string => createHash('sha256').update(canonical(config)).digest('hex');

export type SkillViewer = { id: string; role: 'admin' | 'member'; accessLevel?: AccessLevel } | null | undefined;
const normalizeMinLevel = (value: unknown): SkillMinLevel => {
  if (value === undefined || value === null || value === '') return 0;
  if (value === 0 || value === 1 || value === 2 || value === 3) return value;
  throw new DomainError('可见等级只能是 0（公开）、1（L1+）、2（L2+）或 3（L3 专属）。');
};
function json<T>(value: string): T { return JSON.parse(value) as T; }
function toSkill(row: Row): Skill {
  const rawMin = Number(row.min_level ?? 0);
  const minLevel: SkillMinLevel = rawMin === 3 ? 3 : rawMin === 2 ? 2 : rawMin === 1 ? 1 : 0;
  return { id: String(row.id), key: String(row.key), name: String(row.name), description: String(row.description), collection: String(row.collection ?? DEFAULT_COLLECTION) || DEFAULT_COLLECTION, tags: json<string[]>(String(row.tags_json)), source: (String(row.source ?? 'enterprise') as Skill['source']), minLevel, approvalStatus: (String(row.approval_status ?? 'pending') as Skill['approvalStatus']), ownerRef: row.owner_ref === null ? null : String(row.owner_ref), downloadCount: Number(row.download_count ?? 0), createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
}
function toVersion(row: Row): SkillVersion {
  return {
    id: String(row.id),
    skillId: String(row.skill_id),
    version: String(row.version),
    packageHash: String(row.package_hash),
    packagePath: String(row.package_path),
    changelog: String(row.changelog),
    createdBy: String(row.created_by),
    approvalStatus: (String(row.approval_status ?? 'pending') as VersionApprovalStatus),
    reviewNote: row.review_note === null || row.review_note === undefined ? null : String(row.review_note),
    reviewedAt: row.reviewed_at === null || row.reviewed_at === undefined ? null : String(row.reviewed_at),
    reviewedBy: row.reviewed_by === null || row.reviewed_by === undefined ? null : String(row.reviewed_by),
    createdAt: String(row.created_at),
  };
}
function isPreviewableFile(filePath: string, size: number): boolean {
  return size <= 256 * 1024 && !/\.(png|jpe?g|gif|webp|avif|bmp|ico|pdf|zip|woff2?)$/i.test(filePath);
}
function imageContentType(filePath: string): string | null {
  const ext = filePath.toLowerCase().split('.').at(-1) ?? '';
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    avif: 'image/avif',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
  };
  return map[ext] ?? null;
}
function extractFrontMatterField(markdown: string, fieldName: string): string | null {
  const fm = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm) return null;
  const lines = fm[1].split(/\r?\n/);
  const pattern = new RegExp(`^${fieldName}:\\s*(.*)$`, 'i');
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i]!.match(pattern);
    if (!match) continue;
    const raw = match[1]!.trim();
    if (/^[|>][+-]?$/.test(raw)) {
      const block: string[] = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]!) || lines[i + 1]!.trim() === '')) {
        i += 1;
        block.push(lines[i]!.trim());
      }
      const joined = block.filter(Boolean).join(' ').trim();
      return joined || null;
    }
    const clean = raw.replace(/^['"]|['"]$/g, '').trim();
    return clean || null;
  }
  return null;
}
function extractDescriptionFromZip(bytes: Uint8Array): string | null {
  try {
    const files = unzipSync(new Uint8Array(bytes), { filter: (entry) => entry.name === 'SKILL.md' });
    const skillMd = files['SKILL.md'];
    if (!skillMd) return null;
    return extractFrontMatterField(new TextDecoder().decode(skillMd), 'description');
  } catch {
    return null;
  }
}
function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}
function toRelease(row: Row): ReleaseRecord {
  return { id: String(row.id), versionId: String(row.version_id), type: String(row.type) as ReleaseType, note: String(row.note), actorRef: String(row.actor_ref), createdAt: String(row.created_at) };
}
function toRun(row: Row): SkillTestRun {
  return { id: String(row.id), skillVersionId: String(row.version_id), packageHash: String(row.package_hash), configHash: String(row.config_hash), runtime: String(row.runtime), status: String(row.status) as TestRunStatus, inputSnapshot: json<string[]>(String(row.input_json)), checksSnapshot: json<TestChecks>(String(row.checks_json)), exitCode: row.exit_code === null ? null : Number(row.exit_code), output: String(row.output), artifactRef: row.artifact_ref === null ? null : String(row.artifact_ref), startedAt: row.started_at === null ? null : String(row.started_at), finishedAt: row.finished_at === null ? null : String(row.finished_at) };
}

export class SkillService {
  private readonly db: DatabaseSync;
  private readonly packageRoot: string;
  private readonly runRoot: string;
  private running = false;
  private readonly evaluating = new Set<string>();
  private readonly queue: string[] = [];
  private readonly verifiedZipCache = new Map<string, string>();
  private readonly fileListCache = new Map<string, Array<{ path: string; size: number; previewable: boolean }>>();
  private readonly skillMdCache = new Map<string, string>();

  constructor(private readonly options: ServiceOptions) {
    this.packageRoot = path.resolve(options.root, 'packages');
    this.runRoot = path.resolve(options.root, 'runs');
    mkdirSync(this.packageRoot, { recursive: true });
    mkdirSync(this.runRoot, { recursive: true });
    this.db = new DatabaseSync(path.join(options.root, 'omphalos.sqlite'));
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
    this.reconcilePackagePaths();
  }

  private migrate(): void {
    this.db.exec(initialMigration);
    this.db.prepare('INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)').run('001_skill_registry', now());
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('002_catalog_auth')) {
      this.db.exec(catalogMigration);
      this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run('002_catalog_auth', now());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('005_tag_catalog')) {
      this.db.exec(tagCatalogMigration);
      const rows = this.db.prepare('SELECT tags_json FROM skills').all() as Row[];
      for (const row of rows) {
        try { this.registerTags(json<string[]>(String(row.tags_json))); }
        catch { /* 无法解析的旧标签保持在原记录中，不阻止服务启动。 */ }
      }
      this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run('005_tag_catalog', now());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('006_skill_download_count')) {
      this.db.exec(skillDownloadCountMigration);
      this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run('006_skill_download_count', now());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('007_version_approval_policy')) {
      this.db.exec(versionApprovalPolicyMigration);
      this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run('007_version_approval_policy', now());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('008_version_approval')) {
      this.db.exec(versionApprovalMigration);
      this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run('008_version_approval', now());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('009_skill_collections')) {
      this.db.exec(skillCollectionsMigration);
      this.registerCollection(DEFAULT_COLLECTION);
      this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run('009_skill_collections', now());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('010_skill_visibility')) {
      this.db.exec(skillVisibilityMigration);
      this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run('010_skill_visibility', now());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('011_skill_min_level')) {
      this.db.exec(skillMinLevelMigration);
      this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run('011_skill_min_level', now());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('015_skill_evaluations')) {
      this.db.exec(skillEvaluationsMigration);
      this.db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run('015_skill_evaluations', now());
    }
    this.registerCollection(DEFAULT_COLLECTION);
  }
  approvalSettings(): { minorVersionApprovalRequired: boolean; adminVersionApprovalRequired: boolean } {
    const minorRow = this.db.prepare("SELECT value FROM platform_settings WHERE key='minor_version_approval_required'").get() as Row | undefined;
    const legacyRow = this.db.prepare("SELECT value FROM platform_settings WHERE key='admin_version_approval_required'").get() as Row | undefined;
    const required = minorRow ? minorRow.value !== 'false' : (legacyRow ? legacyRow.value !== 'false' : true);
    return { minorVersionApprovalRequired: required, adminVersionApprovalRequired: required };
  }
  setMinorVersionApprovalRequired(required: boolean): { minorVersionApprovalRequired: boolean; adminVersionApprovalRequired: boolean } {
    const stamp = now();
    this.db.prepare("INSERT INTO platform_settings(key,value,updated_at) VALUES('minor_version_approval_required',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").run(String(required), stamp);
    this.db.prepare("INSERT INTO platform_settings(key,value,updated_at) VALUES('admin_version_approval_required',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").run(String(required), stamp);
    return this.approvalSettings();
  }
  setAdminVersionApprovalRequired(required: boolean): { minorVersionApprovalRequired: boolean; adminVersionApprovalRequired: boolean } {
    return this.setMinorVersionApprovalRequired(required);
  }
  resolveVersionApprovalStatus(skillId: string, newVersion: string): 'pending' | 'approved' {
    const skillRow = this.db.prepare('SELECT approval_status FROM skills WHERE id=?').get(skillId) as Row | undefined;
    if (!skillRow || String(skillRow.approval_status ?? 'pending') !== 'approved') return 'pending';
    const approvedRows = this.db.prepare("SELECT version FROM skill_versions WHERE skill_id=? AND approval_status='approved' ORDER BY created_at DESC, rowid DESC").all(skillId) as Row[];
    if (!approvedRows.length) return 'pending';
    const latestApproved = approvedRows.map((row) => String(row.version)).sort(compareSemverDesc)[0]!;
    const base = parseSemver(latestApproved);
    const next = parseSemver(newVersion);
    if (!base || !next) return 'pending';
    if (next[0] !== base[0]) return 'pending';
    if (next[1] !== base[1]) return next[1] > base[1] && !this.approvalSettings().minorVersionApprovalRequired ? 'approved' : 'pending';
    return next[2] > base[2] ? 'approved' : 'pending';
  }
  private registerTags(names: string[]): void {
    const insert = this.db.prepare('INSERT OR IGNORE INTO tag_catalog(name, created_at) VALUES (?, ?)');
    for (const name of names) insert.run(name, now());
  }
  private registerCollection(name: string): string {
    const normalized = normalizeCollection(name);
    this.db.prepare('INSERT OR IGNORE INTO collection_catalog(name, created_at) VALUES (?, ?)').run(normalized, now());
    const row = this.db.prepare('SELECT name FROM collection_catalog WHERE name=?').get(normalized) as Row | undefined;
    return String(row?.name ?? normalized);
  }
  private reconcilePackagePaths(): void {
    const rows = this.db.prepare('SELECT v.id,v.version,v.package_path,v.package_hash,s.key FROM skill_versions v JOIN skills s ON s.id=v.skill_id').all() as Row[];
    const update = this.db.prepare('UPDATE skill_versions SET package_path=? WHERE id=?');
    for (const row of rows) {
      const registeredPath = String(row.package_path);
      try {
        if (path.isAbsolute(registeredPath) && existsSync(registeredPath)
          && sha256(readFileSync(registeredPath)) === String(row.package_hash)) continue;
        const key = safeKey(String(row.key)); const version = safeStoredVersion(String(row.version));
        const candidate = path.join(this.packageRoot, key, `${version}.zip`);
        if (!existsSync(candidate)) continue;
        if (sha256(readFileSync(candidate)) !== String(row.package_hash)) continue;
        update.run(candidate, String(row.id));
      } catch { /* 未能验证的旧路径保持原样，后续按缺包报告处理。 */ }
    }
  }
  close(): void { this.db.close(); }

  listTags(): string[] {
    return (this.db.prepare('SELECT name FROM tag_catalog ORDER BY name COLLATE NOCASE').all() as Row[]).map((row) => String(row.name));
  }

  createTag(value: string): string {
    const name = asString(value, '标签');
    if (Array.from(name).length > 40) throw new DomainError('标签不能超过 40 个字符。');
    this.registerTags([name]);
    const row = this.db.prepare('SELECT name FROM tag_catalog WHERE name=?').get(name) as Row | undefined;
    return String(row?.name ?? name);
  }

  renameTag(oldValue: string, newValue: string): string {
    const existing = this.db.prepare('SELECT name FROM tag_catalog WHERE name=?').get(oldValue) as Row | undefined;
    if (!existing) throw new DomainError('标签不存在。', 404);
    const oldName = String(existing.name);
    const nextName = asString(newValue, '标签');
    if (Array.from(nextName).length > 40) throw new DomainError('标签不能超过 40 个字符。');
    if (nextName === oldName) return oldName;
    const conflict = this.db.prepare('SELECT name FROM tag_catalog WHERE name=? COLLATE NOCASE').get(nextName) as Row | undefined;
    if (conflict && String(conflict.name) !== oldName) throw new DomainError(`标签“${nextName}”已存在。`, 409);
    const stamp = now();
    this.db.prepare('UPDATE tag_catalog SET name=? WHERE name=?').run(nextName, oldName);
    const rows = this.db.prepare('SELECT id, tags_json FROM skills').all() as Row[];
    const updateSkill = this.db.prepare('UPDATE skills SET tags_json=?, updated_at=? WHERE id=?');
    for (const row of rows) {
      const current = json<string[]>(String(row.tags_json));
      let changed = false;
      const mapped = current.map((item) => {
        if (item.localeCompare(oldName, undefined, { sensitivity: 'accent' }) === 0) {
          changed = true;
          return nextName;
        }
        return item;
      });
      if (changed) updateSkill.run(canonical([...new Set(mapped)]), stamp, String(row.id));
    }
    return nextName;
  }

  deleteTag(value: string): void {
    const tag = this.db.prepare('SELECT name FROM tag_catalog WHERE name=?').get(value) as Row | undefined;
    if (!tag) throw new DomainError('标签不存在。', 404);
    const name = String(tag.name);
    const rows = this.db.prepare('SELECT tags_json FROM skills').all() as Row[];
    let boundCount = 0;
    for (const row of rows) {
      const current = json<string[]>(String(row.tags_json));
      if (current.some((item) => item.localeCompare(name, undefined, { sensitivity: 'accent' }) === 0)) {
        boundCount += 1;
      }
    }
    if (boundCount > 0) {
      throw new DomainError(`标签“${name}”已绑定 ${boundCount} 个 Skill，无法删除；请先解除绑定。`, 409);
    }
    this.db.prepare('DELETE FROM tag_catalog WHERE name=?').run(name);
  }

  listCollections(): string[] {
    const names = (this.db.prepare('SELECT name FROM collection_catalog ORDER BY name COLLATE NOCASE').all() as Row[]).map((row) => String(row.name));
    const others = names.filter((name) => name !== DEFAULT_COLLECTION);
    return [DEFAULT_COLLECTION, ...others];
  }

  createCollection(value: string): string {
    const name = asString(value, '合集');
    if (Array.from(name).length > 50) throw new DomainError('合集名称不能超过 50 个字符。');
    return this.registerCollection(name);
  }

  renameCollection(oldValue: string, newValue: string): string {
    const row = this.db.prepare('SELECT name FROM collection_catalog WHERE name=?').get(oldValue) as Row | undefined;
    if (!row) throw new DomainError('合集不存在。', 404);
    const oldName = String(row.name);
    if (oldName === DEFAULT_COLLECTION) throw new DomainError(`默认合集“${DEFAULT_COLLECTION}”不可重命名。`, 400);
    const nextName = asString(newValue, '合集');
    if (Array.from(nextName).length > 50) throw new DomainError('合集名称不能超过 50 个字符。');
    if (nextName === oldName) return oldName;
    const conflict = this.db.prepare('SELECT name FROM collection_catalog WHERE name=? COLLATE NOCASE').get(nextName) as Row | undefined;
    if (conflict && String(conflict.name) !== oldName) throw new DomainError(`合集“${nextName}”已存在。`, 409);
    this.db.prepare('UPDATE collection_catalog SET name=? WHERE name=?').run(nextName, oldName);
    this.db.prepare('UPDATE skills SET collection=?, updated_at=? WHERE collection=? COLLATE NOCASE').run(nextName, now(), oldName);
    return nextName;
  }

  deleteCollection(value: string): void {
    const row = this.db.prepare('SELECT name FROM collection_catalog WHERE name=?').get(value) as Row | undefined;
    if (!row) throw new DomainError('合集不存在。', 404);
    const name = String(row.name);
    if (name === DEFAULT_COLLECTION) throw new DomainError(`默认合集“${DEFAULT_COLLECTION}”不可删除。`, 400);
    const countRow = this.db.prepare('SELECT COUNT(*) AS count FROM skills WHERE collection=? COLLATE NOCASE').get(name) as Row | undefined;
    const boundCount = Number(countRow?.count ?? 0);
    if (boundCount > 0) {
      throw new DomainError(`合集“${name}”已绑定 ${boundCount} 个 Skill，无法删除；请先调整所属 Skill 的合集。`, 409);
    }
    this.db.prepare('DELETE FROM collection_catalog WHERE name=?').run(name);
  }

  canAccessSkill(skill: Pick<Skill, 'minLevel' | 'ownerRef'>, viewer?: SkillViewer): boolean {
    if (viewer?.role === 'admin') return true;
    if (skill.minLevel === 0) return true;
    if (!viewer) return false;
    if (skill.ownerRef === viewer.id) return true;
    return (viewer.accessLevel ?? 1) >= skill.minLevel;
  }

  createSkill(input: { key?: string; name: string; description?: string; collection?: string; tags?: string[]; ownerRef?: string; source?: Skill['source']; minLevel?: SkillMinLevel }): Skill {
    const normalizedName = asString(input.name, '名称');
    const stem = normalizedName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 55);
    let generated = input.key?.trim() || (stem.length >= 2 ? stem : `skill-${randomUUID().slice(0, 8)}`);
    if (!input.key?.trim()) {
      const base = generated;
      let suffix = 2;
      while (this.db.prepare('SELECT 1 FROM skills WHERE key=?').get(generated)) generated = `${base.slice(0, 59)}-${suffix++}`;
    }
    const key = safeKey(generated);
    const stamp = now();
    const collection = this.registerCollection(normalizeCollection(input.collection));
    const minLevel = normalizeMinLevel(input.minLevel);
    const skill: Skill = { id: id(), key, name: normalizedName, description: input.description?.trim() ?? '', collection, tags: stringList(input.tags, '标签'), source: input.source ?? 'enterprise', minLevel, approvalStatus: 'pending', ownerRef: optionalString(input.ownerRef, '负责人引用') || null, downloadCount: 0, createdAt: stamp, updatedAt: stamp };
    this.registerTags(skill.tags);
    try {
      this.db.prepare('INSERT INTO skills(id,key,name,description,tags_json,owner_ref,created_at,updated_at,source,approval_status,collection,min_level) VALUES (@id,@key,@name,@description,@tags,@owner,@created,@updated,@source,@status,@collection,@minLevel)').run({ id: skill.id, key: skill.key, name: skill.name, description: skill.description, tags: canonical(skill.tags), owner: skill.ownerRef, created: stamp, updated: stamp, source: skill.source, status: skill.approvalStatus, collection: skill.collection, minLevel: skill.minLevel });
    } catch (error) {
      if (String(error).includes('UNIQUE')) throw new DomainError(`Skill key “${key}” 已存在。`, 409);
      throw error;
    }
    return skill;
  }

  updateSkill(key: string, input: { description?: string; collection?: string; tags?: string[]; source?: Skill['source']; minLevel?: SkillMinLevel }): Skill {
    const found = this.getSkillRow(key);
    const updated = now();
    const nextDescription = input.description !== undefined ? input.description.trim() : String(found.description ?? '');
    if (nextDescription.length > 2000) throw new DomainError('简介不能超过 2000 个字符。');
    const nextTags = input.tags !== undefined ? stringList(input.tags, '标签') : json<string[]>(String(found.tags_json));
    const nextSource = input.source ?? (String(found.source ?? 'enterprise') as Skill['source']);
    const nextCollection = input.collection !== undefined ? this.registerCollection(normalizeCollection(input.collection)) : (String(found.collection ?? DEFAULT_COLLECTION) || DEFAULT_COLLECTION);
    const currentMin = Number(found.min_level ?? 0);
    const nextMinLevel: SkillMinLevel = input.minLevel !== undefined ? normalizeMinLevel(input.minLevel) : (currentMin === 3 ? 3 : currentMin === 2 ? 2 : currentMin === 1 ? 1 : 0);
    if (nextSource !== 'enterprise' && nextSource !== 'community') throw new DomainError('来源只能是 enterprise 或 community。');
    this.registerTags(nextTags);
    this.db.prepare('UPDATE skills SET description=?, tags_json=?, source=?, collection=?, min_level=?, updated_at=? WHERE id=?').run(nextDescription, canonical(nextTags), nextSource, nextCollection, nextMinLevel, updated, String(found.id));
    return toSkill(this.db.prepare('SELECT * FROM skills WHERE id=?').get(String(found.id)) as Row);
  }
  approveVersion(key: string, version: string, actorRef = 'admin', note?: string, targetVersion?: string): SkillView {
    const skillRow = this.getSkillRow(key);
    const versionRow = this.getVersionRow(key, version);
    const stamp = now();
    const cleanNote = note?.trim() ? note.trim().slice(0, 400) : null;
    const currentVersion = String(versionRow.version);
    const finalVersion = targetVersion?.trim() ? safeVersion(targetVersion.trim()) : currentVersion;
    let finalPath = String(versionRow.package_path);
    let renamed = false;

    if (finalVersion !== currentVersion) {
      if (String(versionRow.approval_status ?? 'pending') !== 'pending') {
        throw new DomainError('已发布的版本号不可更改。', 409);
      }
      const conflict = this.db.prepare('SELECT id FROM skill_versions WHERE skill_id=? AND version=?').get(String(skillRow.id), finalVersion) as Row | undefined;
      if (conflict && String(conflict.id) !== String(versionRow.id)) {
        throw new DomainError(`版本 ${finalVersion} 已存在，请选择其他版本号。`, 409);
      }
      const nextPath = path.join(this.packageRoot, key, `${finalVersion}.zip`);
      if (existsSync(nextPath)) throw new DomainError(`目标版本包 ${finalVersion}.zip 已存在。`, 409);
      if (existsSync(finalPath)) {
        renameSync(finalPath, nextPath);
        renamed = true;
      }
      finalPath = nextPath;
    }

    try {
      this.db.prepare("UPDATE skill_versions SET version=?, package_path=?, approval_status='approved', review_note=?, reviewed_at=?, reviewed_by=? WHERE id=?")
        .run(finalVersion, finalPath, cleanNote, stamp, actorRef, String(versionRow.id));
    } catch (error) {
      if (renamed && existsSync(finalPath)) {
        try { renameSync(finalPath, String(versionRow.package_path)); } catch { /* ignore rollback error */ }
      }
      throw error;
    }
    let description: string | null = null;
    if (!String(skillRow.description ?? '').trim()) {
      try { description = extractDescriptionFromZip(readFileSync(finalPath)); } catch { /* 保持原说明 */ }
    }
    this.db.prepare("UPDATE skills SET approval_status='approved', description=COALESCE(?,description), updated_at=? WHERE id=?")
      .run(description, stamp, String(skillRow.id));
    return this.getSkill(key, true);
  }
  rejectVersion(key: string, version: string, actorRef = 'admin', note: string): SkillView {
    const skillRow = this.getSkillRow(key);
    const versionRow = this.getVersionRow(key, version);
    const reason = note?.trim() ?? '';
    if (!reason) throw new DomainError('请填写驳回原因。');
    if (reason.length > 400) throw new DomainError('驳回原因不能超过 400 个字符。');
    if (String(versionRow.approval_status ?? 'pending') !== 'pending') throw new DomainError('只有待审批的版本可以驳回。', 409);
    const stamp = now();
    this.db.prepare("UPDATE skill_versions SET approval_status='rejected', review_note=?, reviewed_at=?, reviewed_by=? WHERE id=?")
      .run(reason, stamp, actorRef, String(versionRow.id));
    this.db.prepare('UPDATE skills SET updated_at=? WHERE id=?').run(stamp, String(skillRow.id));
    return this.getSkill(key, true);
  }
  approveSkill(key: string, actorRef = 'admin'): Skill {
    const row = this.getSkillRow(key);
    const pending = this.db.prepare("SELECT version FROM skill_versions WHERE skill_id=? AND approval_status='pending' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(String(row.id)) as Row | undefined;
    if (pending) {
      this.approveVersion(key, String(pending.version), actorRef);
      return toSkill(this.db.prepare('SELECT * FROM skills WHERE id=?').get(String(row.id)) as Row);
    }
    const approved = this.db.prepare("SELECT 1 FROM skill_versions WHERE skill_id=? AND approval_status='approved' LIMIT 1").get(String(row.id));
    if (approved) {
      this.db.prepare("UPDATE skills SET approval_status='approved',updated_at=? WHERE id=?").run(now(), String(row.id));
      return toSkill(this.db.prepare('SELECT * FROM skills WHERE id=?').get(String(row.id)) as Row);
    }
    throw new DomainError('请先上传待审批的 Skill 文件包。', 409);
  }
  unpublishSkill(key: string): Skill {
    const row = this.getSkillRow(key);
    this.db.prepare("UPDATE skills SET approval_status='pending',updated_at=? WHERE id=?").run(now(), String(row.id));
    return toSkill(this.db.prepare('SELECT * FROM skills WHERE id=?').get(String(row.id)) as Row);
  }
  async deleteSkill(key: string): Promise<void> {
    const row = this.getSkillRow(key);
    const skillId = String(row.id);
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM test_runs WHERE version_id IN (SELECT id FROM skill_versions WHERE skill_id=?)').run(skillId);
      this.db.prepare('DELETE FROM releases WHERE version_id IN (SELECT id FROM skill_versions WHERE skill_id=?)').run(skillId);
      this.db.prepare('DELETE FROM skill_versions WHERE skill_id=?').run(skillId);
      this.db.prepare('DELETE FROM skills WHERE id=?').run(skillId);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    const targetDir = path.resolve(this.packageRoot, key);
    if (targetDir.startsWith(`${this.packageRoot}${path.sep}`)) {
      await rm(targetDir, { recursive: true, force: true });
    }
  }

  private getSkillRow(key: string): Row {
    const row = this.db.prepare('SELECT * FROM skills WHERE key=?').get(key) as Row | undefined;
    if (!row) throw new DomainError(`不存在 key 为 “${key}” 的 Skill。`, 404);
    return row;
  }
  private getVersionRow(key: string, version: string): Row {
    const row = this.db.prepare('SELECT v.* FROM skill_versions v JOIN skills s ON s.id=v.skill_id WHERE s.key=? AND v.version=?').get(key, version) as Row | undefined;
    if (!row) throw new DomainError(`Skill “${key}” 不存在版本 ${version}。`, 404);
    return row;
  }

  inspectArchive(fileName: string, bytes: Uint8Array): { name: string | null; description: string | null; skillMd: string; fileCount: number } {
    let pack: ValidPackage;
    try { pack = packageFromSkillUpload(fileName, bytes); }
    catch (error) { if (error instanceof ValidationError) throw new DomainError(error.message); throw error; }
    const skillMd = new TextDecoder().decode(pack.files.get('SKILL.md'));
    return {
      name: extractFrontMatterField(skillMd, 'name'),
      description: extractFrontMatterField(skillMd, 'description'),
      skillMd,
      fileCount: pack.files.size,
    };
  }

  async createVersion(key: string, input: { version?: string; changelog?: string; actorRef?: string; testConfig?: TestConfig | null; files?: PackageFile[]; rawFiles?: Array<{ path: string; bytes: Uint8Array }>; removeFiles?: string[]; zip?: Uint8Array; fileName?: string; skillMdOverride?: string; baseVersion?: string; approvalStatus?: 'pending' | 'approved' }): Promise<SkillVersion> {
    const skill = this.getSkillRow(key);
    const pendingRow = this.db.prepare("SELECT version FROM skill_versions WHERE skill_id=? AND approval_status='pending' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(String(skill.id)) as Row | undefined;
    if (pendingRow) throw new DomainError(`当前已有待审批版本 v${String(pendingRow.version)}，请等待审批通过或驳回后再发布新版本。`, 409);
    const version = safeVersion(input.version?.trim() || this.nextVersion(String(skill.id)));
    if (this.db.prepare('SELECT 1 FROM skill_versions WHERE skill_id=? AND version=?').get(String(skill.id), version)) throw new DomainError(`版本 ${version} 已存在，已发布包不可覆盖。`, 409);
    let pack: ValidPackage;
    try {
      if (input.zip) {
        pack = packageFromSkillUpload(input.fileName ?? 'package.zip', input.zip);
        if (input.skillMdOverride !== undefined) {
          const merged = new Map(pack.files);
          merged.set('SKILL.md', new TextEncoder().encode(input.skillMdOverride));
          pack = validateFiles(merged);
        }
      }
      else if (input.rawFiles) pack = validateFiles(new Map(input.rawFiles.map((file) => [file.path, file.bytes])));
      else if (input.baseVersion) {
        const base = this.getVersionRow(key, input.baseVersion);
        const prior = packageFromZip(await readFile(String(base.package_path)));
        const files = new Map(prior.files);
        for (const filePath of input.removeFiles ?? []) files.delete(filePath);
        for (const file of input.files ?? []) files.set(file.path, Uint8Array.from(Buffer.from(file.contentBase64, 'base64')));
        pack = validateFiles(files);
      } else pack = packageFromJson(input.files ?? []);
    }
    catch (error) { if (error instanceof ValidationError) throw new DomainError(error.message); throw error; }
    const changelog = optionalString(input.changelog, '变更说明');
    const createdBy = optionalString(input.actorRef, '操作者引用') || 'local-admin';
    const versionStatus: VersionApprovalStatus = input.approvalStatus ?? 'pending';
    const stamp = now();
    const filePath = await this.persistPackage(key, version, pack);
    const result: SkillVersion = {
      id: id(),
      skillId: String(skill.id),
      version,
      packageHash: pack.hash,
      packagePath: filePath,
      changelog,
      createdBy,
      approvalStatus: versionStatus,
      reviewNote: null,
      reviewedAt: versionStatus === 'approved' ? stamp : null,
      reviewedBy: versionStatus === 'approved' ? createdBy : null,
      createdAt: stamp,
    };
    const testConfig = input.testConfig === undefined ? null : this.validateConfig(input.testConfig);
    try {
      this.db.prepare(
        'INSERT INTO skill_versions(id,skill_id,version,package_hash,package_path,changelog,created_by,created_at,test_config_json,approval_status,review_note,reviewed_at,reviewed_by) VALUES (@id,@skillId,@version,@hash,@path,@changelog,@createdBy,@createdAt,@config,@approvalStatus,@reviewNote,@reviewedAt,@reviewedBy)',
      ).run({
        id: result.id,
        skillId: result.skillId,
        version: result.version,
        hash: result.packageHash,
        path: result.packagePath,
        changelog: result.changelog,
        createdBy: result.createdBy,
        createdAt: result.createdAt,
        config: testConfig === null ? null : canonical(testConfig),
        approvalStatus: result.approvalStatus,
        reviewNote: result.reviewNote,
        reviewedAt: result.reviewedAt,
        reviewedBy: result.reviewedBy,
      });
      const skillMd = new TextDecoder().decode(pack.files.get('SKILL.md'));
      const description = extractFrontMatterField(skillMd, 'description');
      const skillWasApproved = String(skill.approval_status ?? 'pending') === 'approved';
      if (versionStatus === 'approved') {
        this.db.prepare("UPDATE skills SET approval_status='approved', description=COALESCE(?,description), updated_at=? WHERE id=?").run(description, stamp, result.skillId);
      } else if (!skillWasApproved) {
        this.db.prepare('UPDATE skills SET description=COALESCE(?,description), updated_at=? WHERE id=?').run(description, stamp, result.skillId);
      } else {
        this.db.prepare('UPDATE skills SET updated_at=? WHERE id=?').run(stamp, result.skillId);
      }
    } catch (error) {
      await rm(filePath, { force: true });
      throw error;
    }
    return result;
  }

  private async persistPackage(key: string, version: string, pack: ValidPackage): Promise<string> {
    const targetDir = path.join(this.packageRoot, key);
    const target = path.join(targetDir, `${version}.zip`);
    await mkdir(targetDir, { recursive: true });
    if (existsSync(target)) throw new DomainError('版本包路径已存在，拒绝覆盖不可变包。', 409);
    const temporary = `${target}.${id()}.tmp`;
    await writeFile(temporary, pack.zip, { flag: 'wx' });
    const storedHash = sha256(await readFile(temporary));
    if (storedHash !== pack.hash) { await rm(temporary, { force: true }); throw new DomainError('落盘后的包哈希不匹配。', 500); }
    await rename(temporary, target);
    return target;
  }

  private validateConfig(config: TestConfig | null): TestConfig | null {
    if (config === null) return null;
    if (typeof config !== 'object' || !Array.isArray(config.inputs) || config.inputs.some((item) => typeof item !== 'string') || !config.checks) throw new DomainError('测试配置格式无效。');
    const timeout = Number(config.checks.timeoutSeconds);
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 900) throw new DomainError('测试超时必须在 1 到 900 秒之间。');
    const list = (value: unknown, name: string): string[] => {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw new DomainError(`${name} 必须是字符串列表。`);
      return value.map((item) => item.trim()).filter(Boolean).map((item) => {
        if (item.startsWith('/') || item.includes('\\') || item.split('/').some((part: string) => part === '..' || part === '')) throw new DomainError(`${name} 包含不安全路径。`);
        return item;
      });
    };
    return { inputs: config.inputs.map((item) => item.trim()).filter(Boolean), checks: { timeoutSeconds: timeout, requiredFiles: list(config.checks.requiredFiles, 'requiredFiles'), jsonFiles: list(config.checks.jsonFiles, 'jsonFiles') } };
  }

  updateTestConfig(key: string, version: string, config: TestConfig | null): VersionView {
    const row = this.getVersionRow(key, version);
    const valid = this.validateConfig(config);
    this.db.prepare('UPDATE skill_versions SET test_config_json=? WHERE id=?').run(valid === null ? null : canonical(valid), String(row.id));
    return this.versionView(this.getVersionRow(key, version));
  }

  release(key: string, version: string, type: ReleaseType, input: { note?: string; actorRef?: string }): ReleaseRecord {
    if (type !== 'beta' && type !== 'stable') throw new DomainError('发布类型只能是 beta 或 stable。');
    const row = this.getVersionRow(key, version);
    const existing = this.db.prepare('SELECT * FROM releases WHERE version_id=? AND type=?').get(String(row.id), type) as Row | undefined;
    if (existing) return toRelease(existing); // 幂等：重复确认不能移动正式版顺序。
    if (type === 'stable') {
      const config = row.test_config_json === null ? null : json<TestConfig>(String(row.test_config_json));
      if (config && config.inputs.length > 0) {
        const ok = this.db.prepare("SELECT 1 FROM test_runs WHERE version_id=? AND package_hash=? AND config_hash=? AND status='passed' LIMIT 1").get(String(row.id), String(row.package_hash), configHash(config));
        if (!ok) throw new DomainError('此版本已配置试跑，必须先获得与当前包和检查配置匹配的通过结果，才能发布正式版。', 409);
      }
    }
    const release: ReleaseRecord = { id: id(), versionId: String(row.id), type, note: optionalString(input.note, '发布说明'), actorRef: optionalString(input.actorRef, '操作者引用') || 'local-admin', createdAt: now() };
    this.db.prepare('INSERT INTO releases VALUES (@id,@versionId,@type,@note,@actorRef,@createdAt)').run({ id: release.id, versionId: release.versionId, type: release.type, note: release.note, actorRef: release.actorRef, createdAt: release.createdAt });
    return release;
  }

  listSkills(query = '', includeUnpublished = false, viewer?: SkillViewer): SkillView[] {
    const needle = `%${query.trim().toLowerCase()}%`;
    const rows = this.db.prepare('SELECT * FROM skills WHERE (lower(key) LIKE ? OR lower(name) LIKE ? OR lower(description) LIKE ? OR lower(tags_json) LIKE ? OR lower(collection) LIKE ?) ORDER BY updated_at DESC').all(needle, needle, needle, needle, needle) as Row[];
    if (includeUnpublished) return rows.map((row) => this.skillView(row, true));
    return rows
      .filter((row) => this.canAccessSkill(toSkill(row), viewer))
      .map((row) => this.skillView(row, false));
  }
  listOwnedSkills(ownerRef: string, query = ''): SkillView[] {
    const needle = `%${query.trim().toLowerCase()}%`;
    const rows = this.db.prepare('SELECT * FROM skills WHERE owner_ref=? AND (lower(key) LIKE ? OR lower(name) LIKE ? OR lower(description) LIKE ? OR lower(tags_json) LIKE ? OR lower(collection) LIKE ?) ORDER BY updated_at DESC').all(ownerRef, needle, needle, needle, needle, needle) as Row[];
    return rows.map((row) => this.skillView(row, true));
  }
  getSkill(key: string, includeUnpublished = false): SkillView {
    const row = this.getSkillRow(key);
    return this.skillView(row, includeUnpublished);
  }
  listPendingReviews(): PendingVersionReview[] {
    const rows = this.db.prepare(`
      SELECT v.*, s.key AS skill_key, s.name AS skill_name, s.source AS skill_source, s.collection AS skill_collection, s.tags_json AS skill_tags_json, s.approval_status AS skill_approval_status
      FROM skill_versions v
      JOIN skills s ON s.id = v.skill_id
      WHERE v.approval_status = 'pending'
      ORDER BY v.created_at DESC, v.rowid DESC
    `).all() as Row[];
    return rows.map((row) => {
      const skillId = String(row.skill_id);
      const version = this.versionView(row);
      const liveRow = this.db.prepare("SELECT version FROM skill_versions WHERE skill_id=? AND approval_status='approved' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(skillId) as Row | undefined;
      const priorRow = liveRow ?? (this.db.prepare('SELECT version FROM skill_versions WHERE skill_id=? AND id<>? AND created_at<=? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(skillId, version.id, version.createdAt) as Row | undefined);
      const skillPublished = String(row.skill_approval_status ?? 'pending') === 'approved';
      return {
        skillKey: String(row.skill_key),
        skillName: String(row.skill_name),
        skillSource: String(row.skill_source ?? 'enterprise') as Skill['source'],
        skillCollection: String(row.skill_collection ?? DEFAULT_COLLECTION) || DEFAULT_COLLECTION,
        skillTags: json<string[]>(String(row.skill_tags_json)),
        skillPublished,
        liveVersion: skillPublished && liveRow ? String(liveRow.version) : null,
        baseVersion: priorRow ? String(priorRow.version) : null,
        version,
      };
    });
  }
  diffVersions(key: string, toVersion: string, fromVersion?: string | null): VersionDiffResult {
    const skillRow = this.getSkillRow(key);
    const toRow = this.getVersionRow(key, toVersion);
    let resolvedFrom: string | null = fromVersion === undefined ? null : fromVersion;
    if (fromVersion === undefined) {
      const liveRow = this.db.prepare("SELECT version FROM skill_versions WHERE skill_id=? AND version<>? AND approval_status='approved' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(String(skillRow.id), toVersion) as Row | undefined;
      resolvedFrom = liveRow ? String(liveRow.version) : null;
    }
    const newFiles = new Map(Object.entries(unzipSync(new Uint8Array(this.readVersionPackage(key, toVersion).bytes))));
    const oldFiles = resolvedFrom
      ? new Map(Object.entries(unzipSync(new Uint8Array(this.readVersionPackage(key, resolvedFrom).bytes))))
      : new Map<string, Uint8Array>();
    return this.buildFileDiff(key, resolvedFrom, String(toRow.version), oldFiles, newFiles);
  }
  async previewDiff(key: string, input: { baseVersion?: string | null; zip?: Uint8Array; fileName?: string; rawFiles?: Array<{ path: string; bytes: Uint8Array }>; files?: PackageFile[]; removeFiles?: string[] }): Promise<VersionDiffResult> {
    const skillRow = this.getSkillRow(key);
    let baseVersion = input.baseVersion ?? null;
    if (baseVersion === null) {
      const liveRow = this.db.prepare("SELECT version FROM skill_versions WHERE skill_id=? AND approval_status='approved' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(String(skillRow.id)) as Row | undefined;
      const latestRow = liveRow ?? (this.db.prepare('SELECT version FROM skill_versions WHERE skill_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(String(skillRow.id)) as Row | undefined);
      baseVersion = latestRow ? String(latestRow.version) : null;
    }
    const oldFiles = baseVersion
      ? new Map(Object.entries(unzipSync(new Uint8Array(this.readVersionPackage(key, baseVersion).bytes))))
      : new Map<string, Uint8Array>();
    let pack: ValidPackage;
    try {
      if (input.zip) pack = packageFromSkillUpload(input.fileName ?? 'package.zip', input.zip);
      else if (input.rawFiles) pack = validateFiles(new Map(input.rawFiles.map((file) => [file.path, file.bytes])));
      else if (baseVersion) {
        const merged = new Map(oldFiles);
        for (const filePath of input.removeFiles ?? []) merged.delete(filePath);
        for (const file of input.files ?? []) merged.set(file.path, Uint8Array.from(Buffer.from(file.contentBase64, 'base64')));
        pack = validateFiles(merged);
      } else pack = packageFromJson(input.files ?? []);
    } catch (error) {
      if (error instanceof ValidationError) throw new DomainError(error.message);
      throw error;
    }
    return this.buildFileDiff(key, baseVersion, '待提交新版本', oldFiles, pack.files);
  }
  private buildFileDiff(skillKey: string, fromVersion: string | null, toVersion: string, oldFiles: Map<string, Uint8Array>, newFiles: Map<string, Uint8Array>): VersionDiffResult {
    const allPaths = [...new Set([...oldFiles.keys(), ...newFiles.keys()])].sort((a, b) => (a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a.localeCompare(b)));
    const summary = { added: 0, modified: 0, removed: 0, unchanged: 0 };
    const decoder = new TextDecoder('utf-8', { fatal: false });
    const files: FileDiffEntry[] = [];
    for (const filePath of allPaths) {
      const prev = oldFiles.get(filePath);
      const next = newFiles.get(filePath);
      if (!prev && next) {
        summary.added += 1;
        const previewable = isPreviewableFile(filePath, next.byteLength);
        files.push({ path: filePath, status: 'added', oldSize: null, newSize: next.byteLength, previewable, newContent: previewable ? decoder.decode(next) : undefined });
      } else if (prev && !next) {
        summary.removed += 1;
        const previewable = isPreviewableFile(filePath, prev.byteLength);
        files.push({ path: filePath, status: 'removed', oldSize: prev.byteLength, newSize: null, previewable, oldContent: previewable ? decoder.decode(prev) : undefined });
      } else if (prev && next) {
        const same = prev.byteLength === next.byteLength && sha256(prev) === sha256(next);
        const previewable = isPreviewableFile(filePath, Math.max(prev.byteLength, next.byteLength));
        if (same) {
          summary.unchanged += 1;
          files.push({ path: filePath, status: 'unchanged', oldSize: prev.byteLength, newSize: next.byteLength, previewable });
        } else {
          summary.modified += 1;
          files.push({ path: filePath, status: 'modified', oldSize: prev.byteLength, newSize: next.byteLength, previewable, oldContent: previewable ? decoder.decode(prev) : undefined, newContent: previewable ? decoder.decode(next) : undefined });
        }
      }
    }
    return { skillKey, fromVersion, toVersion, summary, files };
  }
  private assertVersionReadable(key: string, version: string, includeUnpublished: boolean): void {
    this.getVersionRow(key, version);
    if (includeUnpublished) return;
    const skillRow = this.getSkillRow(key);
    const publicView = this.skillView(skillRow, false);
    if (!publicView.versions.some((entry) => entry.version === version)) {
      throw new DomainError('无权访问未审批或已驳回的版本内容。', 403);
    }
  }

  getEvaluation(key: string, version: string, includeUnpublished = false): SkillEvaluation | null {
    this.assertVersionReadable(key, version, includeUnpublished);
    const row = this.getVersionRow(key, version);
    const result = this.db.prepare('SELECT result_json FROM skill_evaluations WHERE version_id=? AND package_hash=?').get(String(row.id), String(row.package_hash)) as Row | undefined;
    return result ? { ...json<SkillEvaluation>(String(result.result_json)), version } : null;
  }

  async evaluateSkill(key: string, version: string): Promise<SkillEvaluation> {
    const { version: target, bytes } = this.readVersionPackage(key, version);
    if (this.evaluating.has(target.id)) throw new DomainError('该版本正在分析，请稍后再试。', 409);
    this.evaluating.add(target.id);
    try {
      const pack = unzipSync(new Uint8Array(bytes));
      const files: Array<{ path: string; content: string }> = [];
      const omitted: string[] = [];
      let total = 0;
      const names = Object.keys(pack).filter((name) => !name.endsWith('/')).sort((a, b) => a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a.localeCompare(b));
      for (const name of names) {
        const data = pack[name]!;
        if (data.byteLength > 100_000 || total + data.byteLength > 300_000 || /\.(png|jpe?g|gif|webp|pdf|zip|woff2?|ico)$/i.test(name) || data.includes(0)) { omitted.push(name); continue; }
        total += data.byteLength;
        files.push({ path: name, content: new TextDecoder().decode(data) });
      }
      const result = await evaluateWithCodex(files, version, target.packageHash, omitted);
      const current = this.getVersionRow(key, version);
      if (String(current.id) !== target.id || String(current.package_hash) !== target.packageHash) throw new DomainError('版本已变化，请重新分析。', 409);
      this.db.prepare('INSERT INTO skill_evaluations(version_id,package_hash,result_json,created_at) VALUES (?,?,?,?) ON CONFLICT(version_id) DO UPDATE SET package_hash=excluded.package_hash,result_json=excluded.result_json,created_at=excluded.created_at').run(target.id, target.packageHash, JSON.stringify(result), result.createdAt);
      return result;
    } finally { this.evaluating.delete(target.id); }
  }

  listPackageFiles(key: string, version: string, includeUnpublished = false): Array<{ path: string; size: number; previewable: boolean }> {
    this.assertVersionReadable(key, version, includeUnpublished);
    const versionObj = toVersion(this.getVersionRow(key, version));
    const cached = this.fileListCache.get(versionObj.packageHash);
    if (cached) return cached;
    const { bytes } = this.readVersionPackage(key, version);
    const list: Array<{ path: string; size: number; previewable: boolean }> = [];
    unzipSync(new Uint8Array(bytes), {
      filter: (entry) => {
        if (!entry.name.endsWith('/')) {
          list.push({
            path: entry.name,
            size: entry.originalSize,
            previewable: isPreviewableFile(entry.name, entry.originalSize),
          });
        }
        return false;
      },
    });
    setBoundedCache(this.fileListCache, versionObj.packageHash, list, 64);
    return list;
  }

  readPackageFile(key: string, version: string, filePath: string, includeUnpublished = false): string {
    if (filePath.startsWith('/') || filePath.includes('\\') || filePath.split('/').some((part) => !part || part === '.' || part === '..')) throw new DomainError('文件路径无效。');
    this.assertVersionReadable(key, version, includeUnpublished);
    const versionObj = toVersion(this.getVersionRow(key, version));
    if (filePath === 'SKILL.md') {
      const cachedMd = this.skillMdCache.get(versionObj.packageHash);
      if (cachedMd !== undefined) return cachedMd;
    }
    const { bytes } = this.readVersionPackage(key, version);
    let declaredSize: number | null = null;
    const files = unzipSync(new Uint8Array(bytes), {
      filter: (entry) => {
        if (entry.name !== filePath) return false;
        declaredSize = entry.originalSize;
        if (entry.originalSize > 256 * 1024) return false;
        if (/\.(png|jpe?g|gif|webp|avif|bmp|ico|pdf|zip|woff2?)$/i.test(filePath)) return false;
        return true;
      },
    });
    if (declaredSize === null) throw new DomainError('包内文件不存在。', 404);
    if (declaredSize > 256 * 1024) throw new DomainError('文件超过 256 KB，暂不提供在线预览。', 413);
    if (/\.(png|jpe?g|gif|webp|avif|bmp|ico|pdf|zip|woff2?)$/i.test(filePath)) throw new DomainError('该文件类型不支持文本预览。', 415);
    const content = files[filePath];
    if (!content) throw new DomainError('包内文件不存在。', 404);
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(content);
    if (filePath === 'SKILL.md') setBoundedCache(this.skillMdCache, versionObj.packageHash, decoded, 64);
    return decoded;
  }

  readPackageImage(key: string, version: string, filePath: string, includeUnpublished = false): { bytes: Uint8Array; contentType: string } {
    if (filePath.startsWith('/') || filePath.includes('\\') || filePath.split('/').some((part) => !part || part === '.' || part === '..')) throw new DomainError('文件路径无效。');
    const contentType = imageContentType(filePath);
    if (!contentType) throw new DomainError('仅支持常见图片格式预览。', 415);
    this.assertVersionReadable(key, version, includeUnpublished);
    const { bytes } = this.readVersionPackage(key, version);
    let declaredSize: number | null = null;
    const files = unzipSync(new Uint8Array(bytes), {
      filter: (entry) => {
        if (entry.name !== filePath) return false;
        declaredSize = entry.originalSize;
        return entry.originalSize <= 25 * 1024 * 1024;
      },
    });
    if (declaredSize === null) throw new DomainError('包内文件不存在。', 404);
    if (declaredSize > 25 * 1024 * 1024) throw new DomainError('图片超过 25 MB，暂不提供在线预览。', 413);
    const content = files[filePath];
    if (!content) throw new DomainError('包内文件不存在。', 404);
    return { bytes: new Uint8Array(content), contentType };
  }

  async importZipBatch(items: Array<{ fileName: string; zip: Uint8Array; collection?: string; category?: string; tags?: string[]; source?: Skill['source']; ownerRef?: string; createOnly?: boolean }>): Promise<Array<{ key: string; version: string; created: boolean; packageHash: string }>> {
    if (!Array.isArray(items) || items.length === 0 || items.length > 100) throw new DomainError('一次最多导入 100 个 ZIP 文件。');
    const results = [];
    for (const item of items) {
      const fileStem = path.basename(item.fileName, path.extname(item.fileName)).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 55);
      const stem = fileStem.length >= 2 ? fileStem : `skill-${randomUUID().slice(0, 8)}`;
      const pack = packageFromSkillUpload(item.fileName, item.zip);
      const skillText = new TextDecoder().decode(pack.files.get('SKILL.md'));
      const name = extractFrontMatterField(skillText, 'name') || stem;
      const description = extractFrontMatterField(skillText, 'description') || name;
      const itemTags = [...new Set([...(item.tags ?? []), ...(item.category ? [item.category] : [])].map((tag) => tag.trim()).filter(Boolean))];
      let skill: Skill;
      const found = this.db.prepare('SELECT * FROM skills WHERE key=?').get(stem) as Row | undefined;
      if (found && item.createOnly) throw new DomainError(`Skill key “${stem}” 已存在，请联系管理员处理重复包。`, 409);
      if (found) skill = toSkill(found);
      else skill = this.createSkill({ key: stem, name, description, collection: item.collection, tags: itemTags, source: item.source, ownerRef: item.ownerRef });
      if (found && (itemTags.some((tag) => !skill.tags.includes(tag)) || (item.collection && item.collection !== skill.collection))) {
        skill = this.updateSkill(skill.key, { tags: [...new Set([...skill.tags, ...itemTags])], collection: item.collection ?? skill.collection });
      }
      const version = found ? this.nextVersion(skill.id) : '1.0.0';
      const created = await this.createVersion(skill.key, { version, changelog: item.ownerRef ? '提交新 Skill' : '批量导入', actorRef: item.ownerRef || 'admin', zip: item.zip, fileName: item.fileName });
      results.push({ key: skill.key, version, created: !found, packageHash: created.packageHash });
    }
    return results;
  }

  async importDirectoryBatch(items: Array<{ directory: string; files: Array<{ path: string; bytes: Uint8Array }> }>, options: { collection?: string; category?: string; tags?: string[]; source?: Skill['source']; ownerRef?: string } = {}): Promise<Array<{ key: string; version: string; created: boolean; packageHash: string }>> {
    if (!Array.isArray(items) || items.length === 0 || items.length > 100) throw new DomainError('所选目录中需要包含 1 到 100 个 Skill 文件夹。');
    const keys = new Set<string>();
    const validated: Array<{ fileName: string; zip: Uint8Array; collection?: string; category?: string; tags?: string[]; source?: Skill['source']; ownerRef?: string; createOnly: true }> = [];
    for (const item of items) {
      const folderName = path.posix.basename(item.directory.replace(/\/$/, ''));
      const slug = folderName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 55);
      const key = slug.length >= 2 ? slug : `skill-${randomUUID().slice(0, 8)}`;
      if (keys.has(key)) throw new DomainError(`所选目录中有多个 Skill 会生成相同 key：“${key}”。请先调整文件夹名称。`, 409);
      keys.add(key);
      if (this.db.prepare('SELECT 1 FROM skills WHERE key=?').get(key)) throw new DomainError(`Skill key “${key}” 已存在。请先处理重复项，再重新导入。`, 409);
      try {
        const pack = validateFiles(new Map(item.files.map((file) => [file.path, file.bytes])));
        validated.push({ fileName: `${key}.zip`, zip: pack.zip, collection: options.collection, category: options.category, tags: options.tags, source: options.source, ownerRef: options.ownerRef, createOnly: true });
      } catch (error) {
        throw new DomainError(`${folderName || 'Skill 文件夹'}：${error instanceof Error ? error.message : '包校验失败。'}`);
      }
    }
    return this.importZipBatch(validated);
  }

  async submitZip(input: { fileName: string; zip: Uint8Array; ownerRef: string; collection?: string; category?: string; tags?: string[] }): Promise<{ key: string; version: string; created: boolean; packageHash: string }> {
    let pack: ValidPackage;
    try { pack = packageFromSkillUpload(input.fileName, input.zip); }
    catch (error) { if (error instanceof ValidationError) throw new DomainError(error.message); throw error; }
    const [result] = await this.importZipBatch([{ fileName: input.fileName, zip: pack.zip, ownerRef: input.ownerRef, collection: input.collection, category: input.category, tags: input.tags, source: 'enterprise', createOnly: true }]);
    if (!result) throw new DomainError('没有收到 Skill 包。');
    return result;
  }

  async submitDirectory(items: Array<{ directory: string; files: Array<{ path: string; bytes: Uint8Array }> }>, input: { ownerRef: string; collection?: string; tags?: string[] }): Promise<Array<{ key: string; version: string; created: boolean; packageHash: string }>> {
    return this.importDirectoryBatch(items, { ownerRef: input.ownerRef, collection: input.collection, tags: input.tags, source: 'enterprise' });
  }

  private nextVersion(skillId: string): string {
    const rows = this.db.prepare('SELECT version FROM skill_versions WHERE skill_id=?').all(skillId) as Row[];
    if (!rows.length) return '1.0.0';
    const latest = rows.map((row) => String(row.version)).sort(compareSemverDesc)[0]!;
    const parsed = parseSemver(latest);
    return parsed ? `${parsed[0]}.${parsed[1]}.${parsed[2] + 1}` : '1.0.0';
  }
  private resolveActorName(actorRef: string): string {
    if (!actorRef || actorRef === 'local-admin' || actorRef === 'admin') return '管理员';
    try {
      const row = this.db.prepare('SELECT display_name FROM accounts WHERE id=?').get(actorRef) as Row | undefined;
      if (row?.display_name) return String(row.display_name);
    } catch { /* accounts 表在独立单测中可能尚未初始化 */ }
    return actorRef;
  }
  private skillView(row: Row, includeUnpublished = false): SkillView {
    const allVersions = (this.db.prepare('SELECT * FROM skill_versions WHERE skill_id=? ORDER BY created_at DESC, rowid DESC').all(String(row.id)) as Row[]).map((version) => this.versionView(version));
    const skill = toSkill(row);
    const approvedVersions = allVersions.filter((version) => version.approvalStatus === 'approved');
    const pendingVersions = allVersions.filter((version) => version.approvalStatus === 'pending');
    const versions = includeUnpublished
      ? allVersions
      : (skill.approvalStatus === 'approved' && approvedVersions.length > 0
        ? approvedVersions
        : allVersions.filter((version) => version.approvalStatus !== 'rejected'));
    const defaultVersion = skill.approvalStatus === 'approved' && approvedVersions[0]
      ? approvedVersions[0].version
      : (approvedVersions[0]?.version ?? versions[0]?.version ?? null);
    return {
      ...skill,
      versions,
      defaultVersion,
      pendingVersion: pendingVersions[0]?.version ?? null,
      latestVersion: allVersions[0]?.version ?? null,
    };
  }
  private versionView(row: Row): VersionView {
    const version = toVersion(row);
    return {
      id: version.id,
      skillId: version.skillId,
      version: version.version,
      packageHash: version.packageHash,
      changelog: version.changelog,
      createdBy: version.createdBy,
      createdByName: this.resolveActorName(version.createdBy),
      approvalStatus: version.approvalStatus,
      reviewNote: version.reviewNote,
      reviewedAt: version.reviewedAt,
      reviewedBy: version.reviewedBy ? this.resolveActorName(version.reviewedBy) : null,
      createdAt: version.createdAt,
    };
  }

  recordDownload(key: string): void {
    this.db.prepare('UPDATE skills SET download_count=download_count+1 WHERE key=?').run(key);
  }

  download(key: string, requestedVersion?: string): { version: SkillVersion; bytes: Buffer } {
    if (String(this.getSkillRow(key).approval_status) !== 'approved') throw new DomainError('此 Skill 尚未审批通过。', 404);
    let row: Row | undefined;
    if (requestedVersion) {
      row = this.db.prepare('SELECT v.* FROM skill_versions v JOIN skills s ON s.id=v.skill_id WHERE s.key=? AND v.version=?').get(key, requestedVersion) as Row | undefined;
      if (!row) throw new DomainError(`没有已发布的 ${key}@${requestedVersion}。`, 404);
      if (String(row.approval_status ?? 'pending') !== 'approved') throw new DomainError(`版本 ${requestedVersion} 尚未审批通过。`, 404);
    } else {
      row = this.db.prepare("SELECT v.* FROM skill_versions v JOIN skills s ON s.id=v.skill_id WHERE s.key=? AND s.approval_status='approved' AND v.approval_status='approved' ORDER BY v.created_at DESC, v.rowid DESC LIMIT 1").get(key) as Row | undefined;
      if (!row) throw new DomainError(`Skill “${key}” 尚无审批通过的版本。`, 404);
    }
    const result = this.readVersionPackage(key, String(row.version));
    this.db.prepare('UPDATE skills SET download_count=download_count+1 WHERE key=?').run(key);
    return result;
  }

  private readVersionPackage(key: string, versionName: string): { version: SkillVersion; bytes: Buffer } {
    const row = this.getVersionRow(key, versionName);
    const version = toVersion(row);
    if (!existsSync(version.packagePath)) throw new DomainError('已登记版本包缺失，无法下载。', 500);
    const stat = statSync(version.packagePath);
    const statKey = `${version.packagePath}|${stat.size}|${stat.mtimeMs}`;
    const bytes = Buffer.from(requireRead(version.packagePath));
    if (this.verifiedZipCache.get(statKey) !== version.packageHash) {
      if (sha256(bytes) !== version.packageHash) throw new DomainError('已登记版本包校验失败，拒绝下载。', 500);
      setBoundedCache(this.verifiedZipCache, statKey, version.packageHash, 128);
    }
    return { version, bytes };
  }

  startTest(key: string, version: string): SkillTestRun {
    const row = this.getVersionRow(key, version);
    const config = row.test_config_json === null ? null : json<TestConfig>(String(row.test_config_json));
    if (!config || config.inputs.length === 0) throw new DomainError('此版本尚未配置测试输入。', 409);
    const run: SkillTestRun = { id: id(), skillVersionId: String(row.id), packageHash: String(row.package_hash), configHash: configHash(config), runtime: 'codex-cli', status: 'queued', inputSnapshot: config.inputs, checksSnapshot: config.checks, exitCode: null, output: '', artifactRef: null, startedAt: null, finishedAt: null };
    this.db.prepare('INSERT INTO test_runs VALUES (@id,@skillVersionId,@packageHash,@configHash,@runtime,@status,@input,@checks,@exitCode,@output,@artifactRef,@startedAt,@finishedAt)').run({ id: run.id, skillVersionId: run.skillVersionId, packageHash: run.packageHash, configHash: run.configHash, runtime: run.runtime, status: run.status, input: canonical(run.inputSnapshot), checks: canonical(run.checksSnapshot), exitCode: run.exitCode, output: run.output, artifactRef: run.artifactRef, startedAt: run.startedAt, finishedAt: run.finishedAt });
    this.queue.push(run.id); void this.drain();
    return run;
  }
  getRun(runId: string): SkillTestRun {
    const row = this.db.prepare('SELECT * FROM test_runs WHERE id=?').get(runId) as Row | undefined;
    if (!row) throw new DomainError('试跑记录不存在。', 404);
    return toRun(row);
  }
  cancelRun(runId: string): SkillTestRun {
    const run = this.getRun(runId);
    if (run.status === 'queued' || run.status === 'running') {
      this.db.prepare("UPDATE test_runs SET status='cancelled', finished_at=? WHERE id=?").run(now(), runId);
      this.options.runtime.cancel?.(runId);
    }
    return this.getRun(runId);
  }
  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try { while (this.queue.length > 0) { const runId = this.queue.shift()!; if (this.getRun(runId).status === 'queued') await this.execute(runId); } }
    finally { this.running = false; }
  }
  private async execute(runId: string): Promise<void> {
    const run = this.getRun(runId);
    const versionRow = this.db.prepare('SELECT * FROM skill_versions WHERE id=?').get(run.skillVersionId) as Row;
    const version = toVersion(versionRow);
    const started = now();
    this.db.prepare("UPDATE test_runs SET status='running', started_at=? WHERE id=?").run(started, runId);
    const work = await mkdtemp(path.join(this.runRoot, `${runId}-`));
    let output = '';
    let exitCode: number | null = null;
    let runtime = 'codex-cli';
    try {
      const pack = unzipSync(new Uint8Array(await readFile(version.packagePath)));
      for (const [file, body] of Object.entries(pack)) {
        const destination = path.join(work, file);
        await mkdir(path.dirname(destination), { recursive: true });
        await writeFile(destination, body);
      }
      for (const input of run.inputSnapshot) {
        const outcome = await this.options.runtime.run({ runId, version, input, timeoutMs: run.checksSnapshot.timeoutSeconds * 1000, workDir: work, onOutput: () => undefined });
        runtime = outcome.runtime; exitCode = outcome.exitCode; output += outcome.output;
        if (outcome.exitCode !== 0) break;
      }
      if (exitCode === 0) this.assertChecks(work, run.checksSnapshot);
      const latest = this.getRun(runId);
      if (latest.status === 'cancelled') { await rm(work, { recursive: true, force: true }); return; }
      this.finish(runId, exitCode === 0 ? 'passed' : 'failed', exitCode, runtime, output, work);
    } catch (error) {
      if (this.getRun(runId).status === 'cancelled') { await rm(work, { recursive: true, force: true }); return; }
      this.finish(runId, 'failed', exitCode, runtime, `${output}\n${error instanceof Error ? error.message : String(error)}`, work);
    }
  }
  storageStats(): StorageStatsView {
    const skillCount = Number((this.db.prepare('SELECT COUNT(*) AS cnt FROM skills').get() as Row).cnt ?? 0);
    const versionRows = this.db.prepare(
      'SELECT skill_id, package_hash, package_path, created_at FROM skill_versions ORDER BY created_at DESC',
    ).all() as Array<{ skill_id: string; package_hash: string; package_path: string; created_at: string }>;
    let packageBytes = 0;
    const seenPaths = new Set<string>();
    const latestBySkill = new Map<string, { packageHash: string; packagePath: string }>();
    for (const row of versionRows) {
      if (!latestBySkill.has(row.skill_id)) {
        latestBySkill.set(row.skill_id, { packageHash: row.package_hash, packagePath: row.package_path });
      }
      if (!seenPaths.has(row.package_path)) {
        seenPaths.add(row.package_path);
        const abs = row.package_path;
        if (existsSync(abs)) {
          try { packageBytes += statSync(abs).size; } catch { /* ignore stat error */ }
        }
      }
    }
    let fileCount = 0;
    let markdownCount = 0;
    for (const entry of latestBySkill.values()) {
      const cached = this.fileListCache.get(entry.packageHash);
      if (cached) {
        for (const f of cached) {
          fileCount += 1;
          if (/\.(md|markdown|mdx)$/i.test(f.path)) markdownCount += 1;
        }
        continue;
      }
      const abs = entry.packagePath;
      if (!existsSync(abs)) continue;
      try {
        const bytes = readFileSync(abs);
        unzipSync(new Uint8Array(bytes), {
          filter: (item) => {
            if (item.name.endsWith('/')) return false;
            fileCount += 1;
            if (/\.(md|markdown|mdx)$/i.test(item.name)) markdownCount += 1;
            return false;
          },
        });
      } catch { /* ignore corrupt archive in stats */ }
    }
    const dbPath = path.join(this.options.root, 'omphalos.sqlite');
    let databaseBytes = 0;
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${dbPath}${suffix}`;
      if (existsSync(target)) {
        try { databaseBytes += statSync(target).size; } catch { /* ignore */ }
      }
    }
    return {
      path: this.options.root,
      skillCount,
      versionCount: versionRows.length,
      fileCount,
      markdownCount,
      packageBytes,
      databaseBytes,
      totalBytes: packageBytes + databaseBytes,
    };
  }
  private assertChecks(work: string, checks: TestChecks): void {
    for (const file of checks.requiredFiles) if (!existsSync(path.join(work, file))) throw new Error(`检查失败：缺少输出文件 ${file}`);
    for (const file of checks.jsonFiles) {
      const target = path.join(work, file);
      if (!existsSync(target)) throw new Error(`检查失败：缺少 JSON 文件 ${file}`);
      try { JSON.parse(requireRead(target).toString('utf8')); } catch { throw new Error(`检查失败：${file} 不是有效 JSON。`); }
    }
  }
  private finish(runId: string, status: 'passed' | 'failed', exitCode: number | null, runtime: string, output: string, work: string): void {
    const artifact = path.relative(this.options.root, work);
    this.db.prepare('UPDATE test_runs SET status=?, exit_code=?, runtime=?, output=?, artifact_ref=?, finished_at=? WHERE id=? AND status <> ?').run(status, exitCode, runtime, redact(output).slice(-100_000), artifact, now(), runId, 'cancelled');
  }
}

function requireRead(file: string): Buffer { return Buffer.from(readFileSync(file)); }
