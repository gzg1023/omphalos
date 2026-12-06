import path from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { randomUUID } from 'node:crypto';
import { McpServer, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { CodexCliRuntime } from './modules/skill/codex-runtime.js';
import { groupSkillDirectoryEntries } from './modules/skill/directory-import.js';
import { DomainError, SkillService } from './modules/skill/service.js';
import { AuthService } from './modules/auth/auth-service.js';
import { extractBearerToken, IdentityBroker } from './modules/identity/identity-broker.js';
import { detectClientName, UsageTracker } from './modules/usage/usage-tracker.js';
import { pickSystemDirectory, resolveStorageRoot, updateStorageRoot } from './modules/storage/storage-config.js';
import type { AccessLevel, Principal, SkillMinLevel, SkillSource, TokenScope, UsageEventKind } from '@omphalos/contracts';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const defaultStorageRoot = path.join(repoRoot, '.omphalos');
const { storageRoot, configFilePath, envOverride } = resolveStorageRoot(repoRoot, defaultStorageRoot);
await mkdir(storageRoot, { recursive: true });
const databasePath = path.join(storageRoot, 'omphalos.sqlite');
const service = new SkillService({ root: storageRoot, runtime: new CodexCliRuntime() });
const auth = new AuthService(databasePath);
const broker = new IdentityBroker({ storageRoot, databasePath, auth });
const usage = new UsageTracker(databasePath);
const app = new Hono();
const singlePackageLimit = 200 * 1024 * 1024;
const bodyLimit = 200 * 1024 * 1024;
const directoryImportBodyLimit = 512 * 1024 * 1024;
const directoryImportFileLimit = 20_000;

async function readJson<T>(c: Context, allowNull = false): Promise<T> {
  let body: unknown;
  try { body = await c.req.json(); }
  catch { throw new DomainError('请求体必须是有效 JSON。'); }
  if (body === null && allowNull) return body as T;
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new DomainError('请求体必须是 JSON 对象。');
  return body as T;
}

function record(value: unknown, label = '请求体'): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new DomainError(`${label}必须是对象。`);
  return value as Record<string, unknown>;
}
function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new DomainError(`${field} 必须是非空字符串。`);
  return value.trim();
}
function requiredSecret(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.length) throw new DomainError(`${field} 不能为空。`);
  return value;
}
function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new DomainError(`${field} 必须是字符串。`);
  return value;
}
function tags(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 50 || value.some((tag) => typeof tag !== 'string' || tag.length > 80)) throw new DomainError('标签必须是最多 50 个、每个不超过 80 字符的字符串列表。');
  return value as string[];
}
function uploadTags(form: Record<string, unknown>): string[] | undefined {
  if (form.tags !== undefined) {
    if (typeof form.tags !== 'string') throw new DomainError('标签列表格式无效。');
    let parsed: unknown;
    try { parsed = JSON.parse(form.tags); }
    catch { throw new DomainError('标签列表格式无效。'); }
    return tags(parsed);
  }
  const legacy = typeof form.category === 'string' ? form.category.trim() : '';
  return legacy ? [legacy] : undefined;
}
function accessLevelValue(value: unknown, fallback?: AccessLevel): AccessLevel {
  if (value === undefined && fallback !== undefined) return fallback;
  if (value === 1 || value === 2 || value === 3) return value;
  throw new DomainError('用户等级只能是 1（L1）、2（L2）或 3（L3）。');
}
function minLevelValue(value: unknown): SkillMinLevel | undefined {
  if (value === undefined) return undefined;
  if (value === 0 || value === 1 || value === 2 || value === 3) return value;
  throw new DomainError('可见等级只能是 0（公开）、1（L1+）、2（L2+）或 3（L3 专属）。');
}
function skillInput(value: unknown) {
  const body = record(value);
  const source = (body.source ?? 'enterprise') as SkillSource;
  if (source !== 'enterprise' && source !== 'community') throw new DomainError('来源只能是 enterprise 或 community。');
  const minLevel = minLevelValue(body.minLevel) ?? 0;
  return { key: typeof body.key === 'string' && body.key.trim() ? body.key.trim() : undefined, name: requiredString(body.name, '名称'), description: optionalString(body.description, '说明') ?? '', collection: optionalString(body.collection, '合集'), tags: tags(body.tags), minLevel, ownerRef: optionalString(body.ownerRef, '负责人引用'), source };
}
function updateSkillInput(value: unknown) {
  const body = record(value);
  const source = body.source === undefined ? undefined : (body.source as SkillSource);
  if (source !== undefined && source !== 'enterprise' && source !== 'community') throw new DomainError('来源只能是 enterprise 或 community。');
  return { description: optionalString(body.description, '简介'), collection: optionalString(body.collection, '合集'), tags: tags(body.tags), source, minLevel: minLevelValue(body.minLevel) };
}
function cookieValue(header: string | undefined, name: string): string | undefined {
  const part = header?.split(';').map((entry) => entry.trim()).find((entry) => entry.startsWith(`${name}=`));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : undefined;
}
function publicBaseUrl(c: Context): string {
  const configured = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  return new URL(c.req.url).origin;
}
function resolvePrincipal(c: Context, options: { allowToken?: boolean; requiredScope?: TokenScope } = {}): Principal | null {
  const authHeader = c.req.header('authorization');
  const bearer = extractBearerToken(authHeader);
  if (options.allowToken && authHeader !== undefined) {
    return broker.verifyBearerToken(bearer, options.requiredScope ?? 'skillhub:read');
  }
  return broker.verifySession(cookieValue(c.req.header('cookie'), 'omphalos_session'));
}
function principalToViewer(principal: Principal | null) {
  if (!principal) return null;
  return { id: principal.userId, role: principal.role, accessLevel: principal.accessLevel };
}
function optionalSession(c: Context) {
  return auth.session(cookieValue(c.req.header('cookie'), 'omphalos_session'));
}
function requireSkillAccess(c: Context, key: string) {
  const authHeader = c.req.header('authorization');
  if (authHeader !== undefined) {
    const tokenPrincipal = resolvePrincipal(c, { allowToken: true, requiredScope: 'skillhub:read' });
    if (!tokenPrincipal) throw new HTTPException(401, { message: '访问 Token 无效或已失效。' });
    const viewer = principalToViewer(tokenPrincipal);
    const full = service.getSkill(key, true);
    if (!service.canAccessSkill(full, viewer)) throw new HTTPException(403, { message: '当前账号无权查看或下载此 Skill。' });
    return { viewer, full };
  }
  const viewer = optionalSession(c);
  const full = service.getSkill(key, true);
  if (!service.canAccessSkill(full, viewer)) throw new HTTPException(403, { message: '当前账号无权查看或下载此 Skill。' });
  return { viewer, full };
}
function requireSession(c: Context) {
  const profile = auth.session(cookieValue(c.req.header('cookie'), 'omphalos_session'));
  if (!profile) throw new HTTPException(401, { message: '请先登录。' });
  return profile;
}
function requireAdmin(c: Context): void {
  if (requireSession(c).role !== 'admin') throw new HTTPException(403, { message: '只有管理员可以执行此操作。' });
}
function requireSubmitPermission(c: Context) {
  const profile = requireSession(c);
  if (profile.role !== 'admin' && !profile.canSubmit) throw new HTTPException(403, { message: '当前账号仅限浏览与下载，无权提交或发布 Skill。' });
  return profile;
}

app.onError((error, _c) => {
  const status = error instanceof DomainError ? error.statusCode : error instanceof HTTPException ? error.status : 500;
  return new Response(JSON.stringify({ message: error instanceof Error ? error.message : '服务发生未知错误。' }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
  });
});

app.get('/health', (c) => c.json({ ok: true }));
app.get('/api/auth/status', (c) => c.json({ setupRequired: auth.setupRequired(), profile: auth.session(cookieValue(c.req.header('cookie'), 'omphalos_session')) }));
app.post('/api/auth/setup', async (c) => {
  const body = record(await readJson(c));
  try { auth.setup(requiredString(body.name, '名称'), requiredString(body.password, '密码')); }
  catch (error) { throw new DomainError(error instanceof Error ? error.message : String(error), 409); }
  const login = auth.login('admin', requiredString(body.password, '密码'));
  if (!login) throw new DomainError('初始化后无法登录。', 500);
  broker.getOrCreatePersonalToken(login.profile.id);
  c.header('Set-Cookie', `omphalos_session=${encodeURIComponent(login.session)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200`);
  return c.json({ profile: login.profile });
});
app.post('/api/auth/login', async (c) => {
  const body = record(await readJson(c));
  const login = auth.login(requiredString(body.username, '账号'), requiredString(body.password, '密码'));
  if (!login) throw new HTTPException(401, { message: '账号或密码不正确。' });
  c.header('Set-Cookie', `omphalos_session=${encodeURIComponent(login.session)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200`);
  return c.json({ profile: login.profile });
});
app.post('/api/auth/logout', (c) => {
  auth.logout(cookieValue(c.req.header('cookie'), 'omphalos_session'));
  c.header('Set-Cookie', 'omphalos_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  return c.json({ ok: true });
});
app.put('/api/auth/profile', async (c) => {
  const profile = requireSession(c);
  const body = record(await readJson(c));
  try { return c.json(auth.updateProfile(profile.id, requiredString(body.currentPassword, '当前密码'), requiredString(body.name, '名称'), typeof body.newPassword === 'string' && body.newPassword ? body.newPassword : undefined)); }
  catch (error) { throw new DomainError(error instanceof Error ? error.message : String(error), 400); }
});
app.get('/api/auth/token', (c) => {
  const profile = requireSession(c);
  return c.json(broker.getOrCreatePersonalToken(profile.id));
});
app.post('/api/auth/token/rotate', (c) => {
  const profile = requireSession(c);
  return c.json(broker.rotatePersonalToken(profile.id));
});
app.get('/api/auth/bindings', (c) => {
  const profile = requireSession(c);
  return c.json(broker.listServiceBindings(profile.id));
});
app.get('/api/levels', (c) => c.json(auth.levelRules()));
app.get('/api/admin/levels', (c) => { requireAdmin(c); return c.json(auth.levelRules()); });
app.put('/api/admin/levels', async (c) => {
  requireAdmin(c);
  const body = record(await readJson(c));
  if (!Array.isArray(body.rules) || body.rules.length === 0) throw new DomainError('rules 必须是等级规则列表。');
  const parsed = body.rules.map((item, idx) => {
    const entry = record(item, `rules[${idx}]`);
    const level = accessLevelValue(entry.level);
    if (typeof entry.canSubmit !== 'boolean') throw new DomainError(`rules[${idx}].canSubmit 必须是布尔值。`);
    const name = optionalString(entry.name, `rules[${idx}].name`);
    return { level, name, canSubmit: entry.canSubmit };
  });
  try { return c.json(auth.updateLevelRules(parsed)); }
  catch (error) { throw new DomainError(error instanceof Error ? error.message : String(error), 400); }
});
app.get('/api/admin/accounts', (c) => {
  requireAdmin(c);
  return c.json(auth.accounts());
});
app.post('/api/admin/accounts', async (c) => {
  requireAdmin(c);
  const body = record(await readJson(c));
  const accessLevel = accessLevelValue(body.accessLevel, 1);
  try {
    const created = auth.createMember(requiredString(body.username, '登录账号'), requiredString(body.name, '名称'), requiredSecret(body.password, '密码'), accessLevel);
    broker.getOrCreatePersonalToken(created.id);
    return c.json(created, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new DomainError(message.includes('UNIQUE constraint failed') ? '这个登录账号已经存在。' : message, message.includes('UNIQUE constraint failed') ? 409 : 400);
  }
});
app.put('/api/admin/accounts/:id/level', async (c) => {
  requireAdmin(c);
  const id = c.req.param('id');
  const body = record(await readJson(c));
  const accessLevel = accessLevelValue(body.accessLevel);
  try {
    const updated = auth.updateMemberLevel(id, accessLevel);
    const profile = auth.getProfileById(id);
    if (profile) broker.syncSkillHubBinding(profile);
    return c.json(updated);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new DomainError(message, message.includes('不存在') ? 404 : 400);
  }
});
app.post('/api/admin/accounts/:id/reset-password', async (c) => {
  requireAdmin(c);
  const body = record(await readJson(c));
  try { auth.resetMemberPassword(c.req.param('id'), requiredSecret(body.password, '新密码')); }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new DomainError(message, message.includes('不存在') ? 404 : 400);
  }
  return c.json({ ok: true });
});
app.post('/api/admin/accounts/:id/reset-token', (c) => {
  requireAdmin(c);
  try {
    const rotated = broker.rotatePersonalToken(c.req.param('id'));
    return c.json({ prefix: rotated.prefix, createdAt: rotated.createdAt });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new DomainError(message, message.includes('不存在') ? 404 : 400);
  }
});
app.delete('/api/admin/accounts/:id', (c) => {
  requireAdmin(c);
  const id = c.req.param('id');
  try {
    auth.removeMember(id);
    broker.revokeUserTokens(id);
  }
  catch (error) { throw new DomainError(error instanceof Error ? error.message : String(error), 404); }
  return c.json({ ok: true });
});
app.get('/api/skills', (c) => {
  const authHeader = c.req.header('authorization');
  if (authHeader !== undefined) {
    const principal = resolvePrincipal(c, { allowToken: true, requiredScope: 'skillhub:read' });
    if (!principal) throw new HTTPException(401, { message: '访问 Token 无效或已失效。' });
    return c.json(service.listSkills(c.req.query('q') ?? '', false, principalToViewer(principal)).filter((item) => item.approvalStatus === 'approved'));
  }
  return c.json(service.listSkills(c.req.query('q') ?? '', false, optionalSession(c)).filter((item) => item.approvalStatus === 'approved'));
});
app.get('/api/my/skills', (c) => {
  const profile = requireSession(c);
  return c.json(service.listOwnedSkills(profile.id, c.req.query('q') ?? ''));
});
app.get('/api/tags', (c) => c.json(service.listTags()));
app.get('/api/collections', (c) => c.json(service.listCollections()));
app.get('/api/settings/version-approval', (c) => c.json(service.approvalSettings()));
async function parseDirectoryUpload(c: Context) {
  const declaredLength = Number(c.req.header('content-length') ?? 0);
  if (declaredLength > directoryImportBodyLimit) throw new DomainError('批量目录上传超过 512 MB 限制。', 413);
  const form = await c.req.parseBody({ all: true });
  const rawManifest = form.manifest;
  if (typeof rawManifest !== 'string') throw new DomainError('目录文件清单缺失。');
  let manifest: unknown;
  try { manifest = JSON.parse(rawManifest); }
  catch { throw new DomainError('目录文件清单格式无效。'); }
  if (!Array.isArray(manifest) || manifest.length === 0 || manifest.length > directoryImportFileLimit) throw new DomainError(`目录需要包含 1 到 ${directoryImportFileLimit} 个文件。`);
  const entries: Array<{ path: string; bytes: Uint8Array }> = [];
  const seenFields = new Set<string>();
  const seenPaths = new Set<string>();
  let totalBytes = 0;
  for (const candidate of manifest) {
    if (!candidate || typeof candidate !== 'object' || typeof candidate.field !== 'string' || typeof candidate.path !== 'string') throw new DomainError('目录文件清单包含无效条目。');
    const { field, path: filePath } = candidate as { field: string; path: string };
    if (!/^file_\d+$/.test(field) || seenFields.has(field)) throw new DomainError('目录文件清单包含重复或无效的文件编号。');
    if (!filePath || filePath.length > 1024 || filePath.startsWith('/') || filePath.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(filePath) || filePath.includes('\\') || filePath.split('/').some((part) => !part || part === '.' || part === '..')) throw new DomainError(`不允许的目录路径：${filePath}`);
    if (seenPaths.has(filePath)) throw new DomainError(`目录中出现重复文件：${filePath}`);
    const upload = form[field];
    if (!(upload instanceof File)) throw new DomainError(`目录文件缺失：${filePath}`);
    totalBytes += upload.size;
    if (totalBytes > directoryImportBodyLimit) throw new DomainError('批量目录上传超过 512 MB 限制。', 413);
    seenFields.add(field);
    seenPaths.add(filePath);
    entries.push({ path: filePath, bytes: new Uint8Array(await upload.arrayBuffer()) });
  }
  let groups: ReturnType<typeof groupSkillDirectoryEntries>;
  try { groups = groupSkillDirectoryEntries(entries); }
  catch (error) { throw new DomainError(error instanceof Error ? error.message : '目录结构无效。'); }
  if (groups.length === 0) throw new DomainError('所选目录中没有找到 Skill；每个 Skill 文件夹都需要在根目录包含 SKILL.md。');
  if (groups.length > 100) throw new DomainError('一次最多导入 100 个 Skill 文件夹。');
  return { form, groups };
}
app.post('/api/skills/submit', async (c) => {
  const profile = requireSession(c);
  if (!profile.canSubmit) throw new HTTPException(403, { message: '当前账号仅限浏览与下载，无权提交 Skill。' });
  const declaredLength = Number(c.req.header('content-length') ?? 0);
  if (declaredLength > bodyLimit) throw new DomainError('上传包超过 200 MB 限制。', 413);
  const form = await c.req.parseBody();
  const file = form.file;
  const lowerName = file instanceof File ? file.name.toLowerCase() : '';
  if (!(file instanceof File) || (!lowerName.endsWith('.zip') && !lowerName.endsWith('.skill'))) throw new DomainError('请选择 .zip 或 .skill 格式的 Skill 包。');
  if (file.size > singlePackageLimit) throw new DomainError('上传包超过 200 MB 限制。', 413);
  const selectedTags = uploadTags(form);
  const collection = typeof form.collection === 'string' ? form.collection.trim() : undefined;
  const result = await service.submitZip({ fileName: file.name, zip: new Uint8Array(await file.arrayBuffer()), ownerRef: profile.id, collection, tags: selectedTags });
  return c.json(result, 201);
});
app.post('/api/skills/submit-directory', async (c) => {
  const profile = requireSession(c);
  if (!profile.canSubmit) throw new HTTPException(403, { message: '当前账号仅限浏览与下载，无权提交 Skill。' });
  const { form, groups } = await parseDirectoryUpload(c);
  const selectedTags = uploadTags(form);
  const collection = typeof form.collection === 'string' ? form.collection.trim() : undefined;
  const submitted = await service.submitDirectory(groups, { ownerRef: profile.id, collection, tags: selectedTags });
  return c.json(submitted, 201);
});
app.get('/api/admin/skills', (c) => { requireAdmin(c); return c.json(service.listSkills(c.req.query('q') ?? '', true)); });
app.get('/api/admin/reviews/pending', (c) => { requireAdmin(c); return c.json(service.listPendingReviews()); });
app.get('/api/admin/tags', (c) => { requireAdmin(c); return c.json(service.listTags()); });
app.get('/api/admin/collections', (c) => { requireAdmin(c); return c.json(service.listCollections()); });
app.post('/api/admin/collections', async (c) => {
  requireAdmin(c);
  const body = record(await readJson(c));
  return c.json({ name: service.createCollection(requiredString(body.name, '合集')) }, 201);
});
app.put('/api/admin/collections/:name', async (c) => {
  requireAdmin(c);
  const body = record(await readJson(c));
  return c.json({ name: service.renameCollection(c.req.param('name'), requiredString(body.name, '合集')) });
});
app.delete('/api/admin/collections/:name', (c) => {
  requireAdmin(c);
  service.deleteCollection(c.req.param('name'));
  return c.json({ ok: true });
});
app.get('/api/admin/settings/version-approval', (c) => { requireAdmin(c); return c.json(service.approvalSettings()); });
app.get('/api/admin/settings/storage', (c) => { requireAdmin(c); return c.json({ ...service.storageStats(), envOverride }); });
app.post('/api/admin/settings/storage/pick', async (c) => {
  requireAdmin(c);
  try {
    return c.json(await pickSystemDirectory(storageRoot));
  } catch (error) {
    throw new DomainError(error instanceof Error ? error.message : String(error), 400);
  }
});
app.put('/api/admin/settings/storage', async (c) => {
  requireAdmin(c);
  const body = await readJson<Record<string, unknown>>(c);
  const targetPath = requiredString(body.path, '存储目录');
  const migrate = body.migrate === undefined ? true : Boolean(body.migrate);
  try {
    return c.json(await updateStorageRoot({
      currentRoot: storageRoot,
      targetPath,
      migrate,
      configFilePath,
      envOverride,
    }));
  } catch (error) {
    throw new DomainError(error instanceof Error ? error.message : String(error), 400);
  }
});
app.put('/api/admin/settings/version-approval', async (c) => {
  requireAdmin(c);
  const body = record(await readJson(c));
  const raw = body.minorVersionApprovalRequired ?? body.adminVersionApprovalRequired;
  if (typeof raw !== 'boolean') throw new DomainError('次版本审批设置必须是布尔值。');
  return c.json(service.setMinorVersionApprovalRequired(raw));
});
app.post('/api/admin/tags', async (c) => {
  requireAdmin(c);
  const body = record(await readJson(c));
  return c.json({ name: service.createTag(requiredString(body.name, '标签')) }, 201);
});
app.put('/api/admin/tags/:name', async (c) => {
  requireAdmin(c);
  const body = record(await readJson(c));
  return c.json({ name: service.renameTag(c.req.param('name'), requiredString(body.name, '标签')) });
});
app.delete('/api/admin/tags/:name', (c) => {
  requireAdmin(c);
  service.deleteTag(c.req.param('name'));
  return c.json({ ok: true });
});
app.get('/api/skills/:key', (c) => {
  const key = c.req.param('key');
  const { viewer, full } = requireSkillAccess(c, key);
  if (viewer && (viewer.role === 'admin' || full.ownerRef === viewer.id)) return c.json(full);
  return c.json(service.getSkill(key, false));
});
app.get('/api/admin/skills/:key', (c) => { requireAdmin(c); return c.json(service.getSkill(c.req.param('key'), true)); });
app.get('/api/skills/:key/diff', (c) => {
  const key = c.req.param('key');
  const to = c.req.query('to');
  if (!to) throw new DomainError('缺少目标版本参数 to。');
  const fromParam = c.req.query('from');
  const { viewer, full } = requireSkillAccess(c, key);
  const isPrivileged = Boolean(viewer && (viewer.role === 'admin' || full.ownerRef === viewer.id));
  const targetVersion = full.versions.find((v) => v.version === to);
  if (!targetVersion) throw new DomainError(`Skill “${key}” 不存在版本 ${to}。`, 404);
  if (!isPrivileged && targetVersion.approvalStatus !== 'approved') throw new HTTPException(403, { message: '无权查看未审批版本的差异。' });
  if (!isPrivileged && fromParam) {
    const baseVersion = full.versions.find((v) => v.version === fromParam);
    if (!baseVersion) throw new DomainError(`Skill “${key}” 不存在版本 ${fromParam}。`, 404);
    if (baseVersion.approvalStatus !== 'approved') throw new HTTPException(403, { message: '无权查看未审批版本的差异。' });
  }
  const from = fromParam === '' ? null : fromParam;
  return c.json(service.diffVersions(key, to, from));
});
app.get('/api/skills/:key/versions/:version/evaluation', (c) => {
  requireAdmin(c);
  const key = c.req.param('key');
  return c.json(service.getEvaluation(key, c.req.param('version'), true));
});
app.post('/api/admin/skills/:key/versions/:version/evaluation', async (c) => {
  requireAdmin(c);
  try { return c.json(await service.evaluateSkill(c.req.param('key'), c.req.param('version'))); }
  catch (error) { if (error instanceof DomainError) throw error; throw new DomainError(error instanceof Error ? error.message : 'AI 分析失败。', 502); }
});
app.get('/api/skills/:key/versions/:version/files', (c) => {
  const key = c.req.param('key');
  const { viewer, full } = requireSkillAccess(c, key);
  const isPrivileged = Boolean(viewer && (viewer.role === 'admin' || full.ownerRef === viewer.id));
  return c.json(service.listPackageFiles(key, c.req.param('version'), isPrivileged));
});
app.get('/api/skills/:key/versions/:version/file', (c) => {
  const key = c.req.param('key');
  const { viewer, full } = requireSkillAccess(c, key);
  const isPrivileged = Boolean(viewer && (viewer.role === 'admin' || full.ownerRef === viewer.id));
  return c.json({ path: c.req.query('path'), content: service.readPackageFile(key, c.req.param('version'), c.req.query('path') ?? '', isPrivileged) });
});
app.get('/api/skills/:key/versions/:version/raw', (c) => {
  const key = c.req.param('key');
  const { viewer, full } = requireSkillAccess(c, key);
  const isPrivileged = Boolean(viewer && (viewer.role === 'admin' || full.ownerRef === viewer.id));
  const { bytes, contentType } = service.readPackageImage(key, c.req.param('version'), c.req.query('path') ?? '', isPrivileged);
  return c.body(new Uint8Array(bytes), 200, {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'Cache-Control': 'private, max-age=3600',
  });
});
app.get('/api/admin/skills/:key/versions/:version/files', (c) => { requireAdmin(c); return c.json(service.listPackageFiles(c.req.param('key'), c.req.param('version'), true)); });
app.get('/api/admin/skills/:key/versions/:version/file', (c) => { requireAdmin(c); return c.json({ path: c.req.query('path'), content: service.readPackageFile(c.req.param('key'), c.req.param('version'), c.req.query('path') ?? '', true) }); });
app.get('/api/admin/skills/:key/versions/:version/raw', (c) => {
  requireAdmin(c);
  const { bytes, contentType } = service.readPackageImage(c.req.param('key'), c.req.param('version'), c.req.query('path') ?? '', true);
  return c.body(new Uint8Array(bytes), 200, {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'Cache-Control': 'private, max-age=31536000, immutable',
  });
});
app.post('/api/admin/inspect-package', async (c) => {
  requireAdmin(c);
  const declaredLength = Number(c.req.header('content-length') ?? 0);
  if (declaredLength > bodyLimit) throw new DomainError('上传包超过 200 MB 限制。', 413);
  const form = await c.req.parseBody();
  const file = form.file;
  const lowerName = file instanceof File ? file.name.toLowerCase() : '';
  if (!(file instanceof File) || (!lowerName.endsWith('.zip') && !lowerName.endsWith('.skill'))) throw new DomainError('请选择 .zip 或 .skill 格式的 Skill 包。');
  if (file.size > singlePackageLimit) throw new DomainError('上传包超过 200 MB 限制。', 413);
  return c.json(service.inspectArchive(file.name, new Uint8Array(await file.arrayBuffer())));
});
app.post('/api/admin/skills', async (c) => {
  const profile = requireSession(c);
  if (profile.role !== 'admin') throw new HTTPException(403, { message: '只有管理员可以创建 Skill。' });
  return c.json(service.createSkill({ ...skillInput(await readJson(c)), ownerRef: profile.id }));
});
app.put('/api/admin/skills/:key', async (c) => {
  requireAdmin(c); return c.json(service.updateSkill(c.req.param('key'), updateSkillInput(await readJson(c))));
});
app.delete('/api/admin/skills/:key', async (c) => {
  requireAdmin(c);
  await service.deleteSkill(c.req.param('key'));
  return c.json({ ok: true });
});
app.post('/api/admin/skills/:key/approve', (c) => {
  const profile = requireSession(c);
  if (profile.role !== 'admin') throw new HTTPException(403, { message: '只有管理员可以执行此操作。' });
  return c.json(service.approveSkill(c.req.param('key'), profile.id));
});
app.post('/api/admin/skills/:key/versions/:version/approve', async (c) => {
  const profile = requireSession(c);
  if (profile.role !== 'admin') throw new HTTPException(403, { message: '只有管理员可以执行此操作。' });
  const body = (await c.req.json().catch(() => ({}))) as { note?: unknown; targetVersion?: unknown };
  const note = typeof body?.note === 'string' ? body.note : undefined;
  const targetVersion = typeof body?.targetVersion === 'string' && body.targetVersion.trim() ? body.targetVersion.trim() : undefined;
  return c.json(service.approveVersion(c.req.param('key'), c.req.param('version'), profile.id, note, targetVersion));
});
app.post('/api/admin/skills/:key/versions/:version/reject', async (c) => {
  const profile = requireSession(c);
  if (profile.role !== 'admin') throw new HTTPException(403, { message: '只有管理员可以执行此操作。' });
  const body = record(await readJson(c));
  return c.json(service.rejectVersion(c.req.param('key'), c.req.param('version'), profile.id, requiredString(body.note, '驳回原因')));
});
app.post('/api/admin/skills/:key/unpublish', (c) => { requireAdmin(c); return c.json(service.unpublishSkill(c.req.param('key'))); });
app.post('/api/admin/skills/:key/versions', async (c) => {
  requireAdmin(c);
  const body = record(await readJson(c));
  if (!Array.isArray(body.files)) throw new DomainError('files 必须是文件列表。');
  const files = body.files.map((value, index) => {
    const file = record(value, `files[${index}]`);
    return { path: requiredString(file.path, `files[${index}].path`), contentBase64: requiredString(file.contentBase64, `files[${index}].contentBase64`) };
  });
  const version = await service.createVersion(c.req.param('key'), { version: typeof body.version === 'string' && body.version.trim() ? body.version.trim() : undefined, baseVersion: optionalString(body.baseVersion, '基础版本') || undefined, changelog: optionalString(body.changelog, '变更说明'), actorRef: requireSession(c).id, files });
  return c.json({ id: version.id, skillId: version.skillId, version: version.version, packageHash: version.packageHash, createdAt: version.createdAt, approvalStatus: version.approvalStatus });
});
app.get('/api/skills/:key/versions/:version/editor-files', (c) => {
  const profile = requireSubmitPermission(c);
  const skill = service.getSkill(c.req.param('key'), true);
  if (profile.role !== 'admin' && skill.ownerRef !== profile.id) throw new HTTPException(403, { message: '只能为自己提交的 Skill 创建新版本。' });
  return c.json(service.listPackageFiles(c.req.param('key'), c.req.param('version'), true));
});
app.get('/api/skills/:key/versions/:version/editor-file', (c) => {
  const profile = requireSubmitPermission(c);
  const skill = service.getSkill(c.req.param('key'), true);
  if (profile.role !== 'admin' && skill.ownerRef !== profile.id) throw new HTTPException(403, { message: '只能为自己提交的 Skill 创建新版本。' });
  return c.json({ path: c.req.query('path'), content: service.readPackageFile(c.req.param('key'), c.req.param('version'), c.req.query('path') ?? '', true) });
});
app.post('/api/skills/:key/versions', async (c) => {
  const profile = requireSubmitPermission(c);
  const skill = service.getSkill(c.req.param('key'), true);
  if (profile.role !== 'admin' && skill.ownerRef !== profile.id) throw new HTTPException(403, { message: '只能为自己提交的 Skill 创建新版本。' });
  const body = record(await readJson(c));
  if (!Array.isArray(body.files)) throw new DomainError('files 必须是文件列表。');
  if (body.removeFiles !== undefined && (!Array.isArray(body.removeFiles) || body.removeFiles.some((filePath) => typeof filePath !== 'string'))) throw new DomainError('removeFiles 必须是路径列表。');
  const files = body.files.map((value, index) => {
    const file = record(value, `files[${index}]`);
    return { path: requiredString(file.path, `files[${index}].path`), contentBase64: requiredString(file.contentBase64, `files[${index}].contentBase64`) };
  });
  const version = await service.createVersion(c.req.param('key'), { version: typeof body.version === 'string' && body.version.trim() ? body.version.trim() : undefined, baseVersion: optionalString(body.baseVersion, '基础版本') || undefined, changelog: optionalString(body.changelog, '变更说明'), actorRef: profile.id, files, removeFiles: body.removeFiles as string[] | undefined });
  return c.json({ id: version.id, skillId: version.skillId, version: version.version, packageHash: version.packageHash, createdAt: version.createdAt, approvalStatus: version.approvalStatus }, 201);
});
app.post('/api/skills/:key/versions/zip', async (c) => {
  const profile = requireSubmitPermission(c);
  const key = c.req.param('key');
  const skill = service.getSkill(key, true);
  if (profile.role !== 'admin' && skill.ownerRef !== profile.id) throw new HTTPException(403, { message: '只能为自己提交的 Skill 创建新版本。' });
  const contentType = (c.req.header('content-type') ?? '').toLowerCase();
  let bytes: Uint8Array;
  let fileName = 'package.zip';
  let requestedVersion = c.req.query('version') || undefined;
  let baseVersion = c.req.query('baseVersion') || undefined;
  let changelog = c.req.query('changelog');
  let skillMdOverride: string | undefined;
  if (contentType.includes('multipart/form-data')) {
    const form = await c.req.parseBody();
    const file = form.file;
    const lowerName = file instanceof File ? file.name.toLowerCase() : '';
    if (!(file instanceof File) || (!lowerName.endsWith('.zip') && !lowerName.endsWith('.skill'))) throw new DomainError('请选择 .zip 或 .skill 格式的 Skill 包。');
    if (file.size > singlePackageLimit) throw new DomainError('上传包超过 200 MB 限制。', 413);
    bytes = new Uint8Array(await file.arrayBuffer());
    fileName = file.name;
    if (typeof form.version === 'string' && form.version.trim()) requestedVersion = form.version.trim();
    if (typeof form.baseVersion === 'string' && form.baseVersion.trim()) baseVersion = form.baseVersion.trim();
    if (typeof form.changelog === 'string') changelog = form.changelog;
    if (typeof form.skillMdOverride === 'string') skillMdOverride = form.skillMdOverride;
  } else {
    if (!contentType.startsWith('application/zip')) throw new DomainError('请求必须是 application/zip 或 multipart/form-data。');
    const body = Buffer.from(await c.req.arrayBuffer());
    if (body.length > singlePackageLimit) throw new DomainError('上传包超过 200 MB 限制。', 413);
    bytes = body;
  }
  const version = await service.createVersion(key, { version: requestedVersion, baseVersion, changelog, actorRef: profile.id, zip: bytes, fileName, skillMdOverride });
  return c.json({ id: version.id, skillId: version.skillId, version: version.version, packageHash: version.packageHash, createdAt: version.createdAt, approvalStatus: version.approvalStatus }, 201);
});
app.post('/api/skills/:key/versions/directory', async (c) => {
  const profile = requireSubmitPermission(c);
  const key = c.req.param('key');
  const skill = service.getSkill(key, true);
  if (profile.role !== 'admin' && skill.ownerRef !== profile.id) throw new HTTPException(403, { message: '只能为自己提交的 Skill 创建新版本。' });
  const { form, groups } = await parseDirectoryUpload(c);
  if (groups.length !== 1) throw new DomainError('发布新版本请选择单个 Skill 文件夹（根目录需包含 SKILL.md）。');
  const requestedVersion = typeof form.version === 'string' && form.version.trim() ? form.version.trim() : undefined;
  const baseVersion = typeof form.baseVersion === 'string' && form.baseVersion.trim() ? form.baseVersion.trim() : undefined;
  const changelog = typeof form.changelog === 'string' ? form.changelog : undefined;
  const version = await service.createVersion(key, { version: requestedVersion, baseVersion, changelog, actorRef: profile.id, rawFiles: groups[0]!.files });
  return c.json({ id: version.id, skillId: version.skillId, version: version.version, packageHash: version.packageHash, createdAt: version.createdAt, approvalStatus: version.approvalStatus }, 201);
});
app.post('/api/skills/:key/versions/preview-diff', async (c) => {
  const profile = requireSubmitPermission(c);
  const key = c.req.param('key');
  const skill = service.getSkill(key, true);
  if (profile.role !== 'admin' && skill.ownerRef !== profile.id) throw new HTTPException(403, { message: '只能为自己提交的 Skill 预览新版本差异。' });
  const contentType = (c.req.header('content-type') ?? '').toLowerCase();
  if (contentType.includes('multipart/form-data')) {
    const form = await c.req.parseBody({ all: true });
    const baseVersion = typeof form.baseVersion === 'string' && form.baseVersion.trim() ? form.baseVersion.trim() : null;
    if (typeof form.manifest === 'string') {
      let manifest: unknown;
      try { manifest = JSON.parse(form.manifest); } catch { throw new DomainError('目录文件清单格式无效。'); }
      if (!Array.isArray(manifest) || manifest.length === 0 || manifest.length > directoryImportFileLimit) throw new DomainError('目录文件数量无效。');
      const entries: Array<{ path: string; bytes: Uint8Array }> = [];
      const seenFields = new Set<string>();
      const seenPaths = new Set<string>();
      let totalBytes = 0;
      for (const candidate of manifest) {
        if (!candidate || typeof candidate !== 'object' || typeof candidate.field !== 'string' || typeof candidate.path !== 'string') throw new DomainError('目录文件清单包含无效条目。');
        const { field, path: filePath } = candidate as { field: string; path: string };
        if (!/^file_\d+$/.test(field) || seenFields.has(field)) throw new DomainError('目录文件清单包含重复或无效的文件编号。');
        if (!filePath || filePath.length > 1024 || filePath.startsWith('/') || filePath.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(filePath) || filePath.includes('\\') || filePath.split('/').some((part) => !part || part === '.' || part === '..')) throw new DomainError(`不允许的目录路径：${filePath}`);
        if (seenPaths.has(filePath)) throw new DomainError(`目录中出现重复文件：${filePath}`);
        const upload = form[field];
        if (!(upload instanceof File)) throw new DomainError(`目录文件缺失：${filePath}`);
        totalBytes += upload.size;
        if (totalBytes > singlePackageLimit) throw new DomainError('预览包超过 200 MB 限制。', 413);
        seenFields.add(field);
        seenPaths.add(filePath);
        entries.push({ path: filePath, bytes: new Uint8Array(await upload.arrayBuffer()) });
      }
      let groups: ReturnType<typeof groupSkillDirectoryEntries>;
      try { groups = groupSkillDirectoryEntries(entries); } catch (error) { throw new DomainError(error instanceof Error ? error.message : '目录结构无效。'); }
      if (groups.length !== 1) throw new DomainError('请选择单个包含 SKILL.md 的 Skill 文件夹。');
      return c.json(await service.previewDiff(key, { baseVersion, rawFiles: groups[0]!.files }));
    }
    const file = form.file;
    const lowerName = file instanceof File ? file.name.toLowerCase() : '';
    if (!(file instanceof File) || (!lowerName.endsWith('.zip') && !lowerName.endsWith('.skill'))) throw new DomainError('请选择 .zip 或 .skill 格式的 Skill 包。');
    if (file.size > singlePackageLimit) throw new DomainError('上传包超过 200 MB 限制。', 413);
    return c.json(await service.previewDiff(key, { baseVersion, zip: new Uint8Array(await file.arrayBuffer()), fileName: file.name }));
  }
  const body = record(await readJson(c));
  const files = Array.isArray(body.files) ? body.files.map((value, index) => {
    const file = record(value, `files[${index}]`);
    return { path: requiredString(file.path, `files[${index}].path`), contentBase64: requiredString(file.contentBase64, `files[${index}].contentBase64`) };
  }) : [];
  const removeFiles = Array.isArray(body.removeFiles) ? body.removeFiles.filter((p): p is string => typeof p === 'string') : [];
  return c.json(await service.previewDiff(key, { baseVersion: optionalString(body.baseVersion, '基础版本') || null, files, removeFiles }));
});
app.post('/api/admin/skills/:key/versions/zip', async (c) => {
  requireAdmin(c);
  const contentType = c.req.header('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('application/zip')) throw new DomainError('请求必须是 application/zip。');
  const declaredLength = Number(c.req.header('content-length') ?? 0);
  if (declaredLength > bodyLimit) throw new DomainError('上传包超过 200 MB 限制。', 413);
  const body = Buffer.from(await c.req.arrayBuffer());
  if (body.length > singlePackageLimit) throw new DomainError('上传包超过 200 MB 限制。', 413);
  const version = await service.createVersion(c.req.param('key'), { version: c.req.query('version') || undefined, changelog: c.req.query('changelog'), zip: body, actorRef: requireSession(c).id });
  return c.json({ id: version.id, skillId: version.skillId, version: version.version, packageHash: version.packageHash, createdAt: version.createdAt, approvalStatus: version.approvalStatus });
});
app.post('/api/admin/import', async (c) => {
  requireAdmin(c);
  const form = await c.req.parseBody({ all: true });
  const uploads = form.files;
  const files = Array.isArray(uploads) ? uploads : uploads ? [uploads] : [];
  const zipFiles = files.filter((file): file is File => file instanceof File && (file.name.toLowerCase().endsWith('.zip') || file.name.toLowerCase().endsWith('.skill')));
  if (zipFiles.length !== files.length) throw new DomainError('请选择 .zip 或 .skill 格式的 Skill 包。');
  const selectedTags = uploadTags(form);
  const collection = typeof form.collection === 'string' ? form.collection.trim() : undefined;
  const source: SkillSource = form.source === 'community' ? 'community' : 'enterprise';
  const items = await Promise.all(zipFiles.map(async (file) => ({ fileName: file.name, zip: new Uint8Array(await file.arrayBuffer()), collection, tags: selectedTags, source })));
  const imported = await service.importZipBatch(items);
  return c.json(imported.map((item) => {
    const view = service.getSkill(item.key, true);
    const ver = view.versions.find((v) => v.version === item.version);
    return { ...item, approvalStatus: ver?.approvalStatus === 'approved' ? 'approved' : 'pending' };
  }));
});
app.post('/api/admin/import-directory', async (c) => {
  requireAdmin(c);
  const { form, groups } = await parseDirectoryUpload(c);
  const selectedTags = uploadTags(form);
  const collection = typeof form.collection === 'string' ? form.collection.trim() : undefined;
  const source: SkillSource = form.source === 'community' ? 'community' : 'enterprise';
  const imported = await service.importDirectoryBatch(groups, { collection, tags: selectedTags, source });
  return c.json(imported.map((item) => ({ ...item, approvalStatus: 'pending' })), 201);
});
app.get('/api/admin/usage', (c) => {
  requireAdmin(c);
  const rawKind = c.req.query('kind')?.trim();
  const validKinds: UsageEventKind[] = ['mcp_search', 'mcp_get_skill', 'mcp_read_file', 'download'];
  const kind = validKinds.includes(rawKind as UsageEventKind) ? (rawKind as UsageEventKind) : undefined;
  const limit = Number(c.req.query('limit') ?? 30);
  const offset = Number(c.req.query('offset') ?? 0);
  const skillKey = c.req.query('skillKey')?.trim() || undefined;
  const accountId = c.req.query('accountId')?.trim() || undefined;
  return c.json(usage.queryStats({
    limit: Number.isFinite(limit) ? limit : 30,
    offset: Number.isFinite(offset) ? offset : 0,
    kind,
    skillKey,
    accountId,
  }));
});
app.get('/api/download/:key', (c) => {
  const startedAt = Date.now();
  const key = c.req.param('key');
  const requestedVersion = c.req.query('version');
  const actor = resolvePrincipal(c, { allowToken: true, requiredScope: 'skillhub:read' });
  const clientName = detectClientName(c.req.header('user-agent'));
  try {
    requireSkillAccess(c, key);
    const result = service.download(key, requestedVersion);
    usage.record({
      kind: 'download',
      toolName: 'download_package',
      durationMs: Date.now() - startedAt,
      payloadBytes: result.bytes.byteLength,
      clientName,
      accountId: actor?.userId ?? null,
      accountName: actor?.name ?? '',
      username: actor?.username ?? '',
      skillKey: key,
      version: result.version.version,
      status: 'ok',
    });
    return c.body(new Uint8Array(result.bytes), 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${key}-${result.version.version}.zip"`,
      'X-Omphalos-Version': result.version.version,
      'X-Omphalos-SHA256': result.version.packageHash,
    });
  } catch (error) {
    usage.record({
      kind: 'download',
      toolName: 'download_package',
      durationMs: Date.now() - startedAt,
      clientName,
      accountId: actor?.userId ?? null,
      accountName: actor?.name ?? '',
      username: actor?.username ?? '',
      skillKey: key,
      version: requestedVersion ?? null,
      status: 'error',
      detail: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
});

app.all('/mcp', async (c) => {
  const bearer = extractBearerToken(c.req.header('authorization'));
  const principal = broker.verifyBearerToken(bearer, 'skillhub:read');
  if (!principal) {
    return new Response(JSON.stringify({ message: '缺少或无效的访问 Token，请在请求头中携带 Authorization: Bearer <token>。' }), {
      status: 401,
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'WWW-Authenticate': 'Bearer realm="skillhub"',
      },
    });
  }
  const viewer = principalToViewer(principal);
  const resolveMcpSkill = (key: string, version?: string): { ok: false; error: string } | { ok: true; skill: ReturnType<SkillService['getSkill']>; resolved: string } => {
    let skill: ReturnType<SkillService['getSkill']>;
    try { skill = service.getSkill(key, true); }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : `未找到 Skill “${key}”。` }; }
    if (!service.canAccessSkill(skill, viewer)) return { ok: false, error: `无权访问 Skill “${key}”。` };
    if (skill.approvalStatus !== 'approved') return { ok: false, error: `Skill “${key}” 尚无审批通过的版本。` };
    const approvedVersions = skill.versions.filter((item) => item.approvalStatus === 'approved');
    const resolved = version ?? approvedVersions[0]?.version ?? null;
    if (!resolved) return { ok: false, error: `Skill “${key}” 尚无审批通过的版本。` };
    if (!approvedVersions.some((item) => item.version === resolved)) return { ok: false, error: `版本 ${resolved} 尚未审批通过。` };
    return { ok: true, skill, resolved };
  };
  const baseUrl = publicBaseUrl(c);
  const clientName = detectClientName(c.req.header('user-agent'));
  const mcp = new McpServer({ name: 'skillhub', version: '0.2.0' });
  mcp.registerTool('get_skill', {
    description: '读取指定 Skill 的 SKILL.md、包内文件清单与完整 ZIP 下载地址；不指定版本时读取最新审批通过版本。',
    inputSchema: z.object({ key: z.string(), version: z.string().optional() }),
  }, async ({ key, version }) => {
    const startedAt = Date.now();
    const res = resolveMcpSkill(key, version);
    if (!res.ok) {
      usage.record({
        kind: 'mcp_get_skill',
        toolName: 'get_skill',
        durationMs: Date.now() - startedAt,
        clientName,
        accountId: principal.userId,
        accountName: principal.name,
        username: principal.username,
        skillKey: key,
        version: version ?? null,
        status: 'error',
        detail: res.error,
      });
      return { content: [{ type: 'text', text: res.error }], isError: true };
    }
    const { skill, resolved } = res;
    try {
      const content = service.readPackageFile(key, resolved, 'SKILL.md');
      const files = service.listPackageFiles(key, resolved);
      service.recordDownload(key);
      const packageUrl = `${baseUrl}/api/download/${encodeURIComponent(key)}?version=${encodeURIComponent(resolved)}`;
      const hasScriptsOrAssets = files.some((file) => file.path !== 'SKILL.md' && (file.path.startsWith('scripts/') || !file.previewable));
      const payload: Record<string, unknown> = {
        key,
        name: skill.name,
        version: resolved,
        source: skill.source,
        collection: skill.collection,
        tags: skill.tags,
        skillMd: content,
        files,
        packageUrl,
      };
      if (hasScriptsOrAssets) {
        payload.installHint = '此 Skill 包含脚本或非文本资源；若需在本地执行，请使用同一个 Bearer Token 从 packageUrl 下载完整 ZIP 并解压到工作目录或 skills 目录。';
      }
      const text = JSON.stringify(payload);
      usage.record({
        kind: 'mcp_get_skill',
        toolName: 'get_skill',
        durationMs: Date.now() - startedAt,
        payloadBytes: Buffer.byteLength(text, 'utf8'),
        clientName,
        accountId: principal.userId,
        accountName: principal.name,
        username: principal.username,
        skillKey: key,
        version: resolved,
        status: 'ok',
      });
      return { content: [{ type: 'text', text }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : '读取 Skill 失败。';
      usage.record({
        kind: 'mcp_get_skill',
        toolName: 'get_skill',
        durationMs: Date.now() - startedAt,
        clientName,
        accountId: principal.userId,
        accountName: principal.name,
        username: principal.username,
        skillKey: key,
        version: resolved,
        status: 'error',
        detail: message,
      });
      return { content: [{ type: 'text', text: message }], isError: true };
    }
  });
  mcp.registerTool('read_skill_file', {
    description: '按路径读取 Skill 包内的文本资源文件（如 references/*.md、scripts/*.py），图片等二进制资源请下载完整 ZIP。',
    inputSchema: z.object({ key: z.string(), file_path: z.string(), version: z.string().optional() }),
  }, async ({ key, file_path, version }) => {
    const startedAt = Date.now();
    const res = resolveMcpSkill(key, version);
    if (!res.ok) {
      usage.record({
        kind: 'mcp_read_file',
        toolName: 'read_skill_file',
        durationMs: Date.now() - startedAt,
        clientName,
        accountId: principal.userId,
        accountName: principal.name,
        username: principal.username,
        skillKey: key,
        version: version ?? null,
        status: 'error',
        detail: `${file_path}: ${res.error}`,
      });
      return { content: [{ type: 'text', text: res.error }], isError: true };
    }
    try {
      const content = service.readPackageFile(key, res.resolved, file_path);
      usage.record({
        kind: 'mcp_read_file',
        toolName: 'read_skill_file',
        durationMs: Date.now() - startedAt,
        payloadBytes: Buffer.byteLength(content, 'utf8'),
        clientName,
        accountId: principal.userId,
        accountName: principal.name,
        username: principal.username,
        skillKey: key,
        version: res.resolved,
        status: 'ok',
        detail: file_path,
      });
      return { content: [{ type: 'text', text: content }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : '读取文件失败。';
      usage.record({
        kind: 'mcp_read_file',
        toolName: 'read_skill_file',
        durationMs: Date.now() - startedAt,
        clientName,
        accountId: principal.userId,
        accountName: principal.name,
        username: principal.username,
        skillKey: key,
        version: res.resolved,
        status: 'error',
        detail: `${file_path}: ${message}`,
      });
      return { content: [{ type: 'text', text: message }], isError: true };
    }
  });
  mcp.registerTool('search_skills', {
    description: '检索当前账号有权限访问的已审批 Skill（默认返回 50 条摘要，支持 offset 分页、limit 最大 200 及 collection 合集筛选，并返回各合集计数）。',
    inputSchema: z.object({
      query: z.string().optional(),
      collection: z.string().optional(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
  }, async ({ query, collection, offset, limit }) => {
    const startedAt = Date.now();
    const cap = limit ?? 50;
    const start = offset ?? 0;
    const approved = service.listSkills(query ?? '', false, viewer).filter((item) => item.approvalStatus === 'approved');
    const collections: Record<string, number> = {};
    for (const item of approved) {
      const col = item.collection || '通用';
      collections[col] = (collections[col] ?? 0) + 1;
    }
    const colFilter = collection?.trim();
    const matched = colFilter ? approved.filter((item) => (item.collection || '通用') === colFilter) : approved;
    const items = matched.slice(start, start + cap).map(({ key, name, description, collection: col, tags, source, defaultVersion }) => ({
      key,
      name,
      description: description.length > 120 ? `${description.slice(0, 120)}…` : description,
      collection: col,
      tags,
      source,
      version: defaultVersion,
    }));
    const text = JSON.stringify({
      total: matched.length,
      offset: start,
      limit: cap,
      hasMore: start + items.length < matched.length,
      collections,
      items,
    });
    usage.record({
      kind: 'mcp_search',
      toolName: 'search_skills',
      durationMs: Date.now() - startedAt,
      payloadBytes: Buffer.byteLength(text, 'utf8'),
      clientName,
      accountId: principal.userId,
      accountName: principal.name,
      username: principal.username,
      status: 'ok',
      detail: [query ? `q=${query}` : '', colFilter ? `collection=${colFilter}` : '', `limit=${cap}`, `total=${matched.length}`].filter(Boolean).join(', '),
    });
    return { content: [{ type: 'text', text }] };
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  await mcp.connect(transport);
  return transport.handleRequest(c.req.raw);
});

const webRoot = fileURLToPath(new URL('../../web/dist', import.meta.url));
const indexPath = path.join(webRoot, 'index.html');
const sendIndex = async (c: Context): Promise<Response> => {
  if (!existsSync(indexPath)) return c.text('前端尚未构建，请先运行 pnpm build。', 503);
  return c.html(await readFile(indexPath, 'utf8'));
};
app.get('/', sendIndex);
app.get('/my-skills', sendIndex);
app.get('/settings', sendIndex);
app.get('/admin', sendIndex);
app.get('/admin/reviews', sendIndex);
app.get('/admin/accounts', sendIndex);
app.get('/admin/usage', sendIndex);
app.get('/admin/storage', sendIndex);
app.get('/submit', sendIndex);
app.get('/login', (c) => c.redirect('/'));
app.get('/admin/access', sendIndex);
app.get('/admin/version-policy', sendIndex);
app.get('/skills/:key', sendIndex);
app.get('/skills/:key/versions/new', sendIndex);
if (existsSync(indexPath)) app.get('/assets/*', serveStatic({ root: webRoot }));

const port = Number(process.env.PORT ?? 4310);
const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`SkillHub 已启动：http://127.0.0.1:${port}`);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  service.close();
  broker.close();
  usage.close();
  auth.close();
  server.close(() => process.exit(0));
});
