import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { SkillRuntimePort } from './skill.ports.js';
import { DomainError, SkillService } from './service.js';
import type { TestConfig } from '@omphalos/contracts';
import { packageFromZip, textFile } from './package-validator.js';
import { strToU8, zipSync } from 'fflate';
import { DatabaseSync } from 'node:sqlite';
import { AuthService } from '../auth/auth-service.js';
import { groupSkillDirectoryEntries } from './directory-import.js';

class FakeRuntime implements SkillRuntimePort {
  constructor(private readonly mode: 'pass' | 'fail' | 'timeout' | 'unavailable' = 'pass') {}
  async run(input: Parameters<SkillRuntimePort['run']>[0]): Promise<{ exitCode: number; runtime: string; output: string }> {
    if (this.mode === 'unavailable') return { exitCode: 127, runtime: 'codex-cli-unavailable', output: 'Codex CLI not found' };
    if (this.mode === 'timeout') return { exitCode: 124, runtime: 'codex-cli', output: 'timed out after configured limit' };
    if (this.mode === 'fail') return { exitCode: 2, runtime: 'codex-cli', output: 'command failed' };
    await writeFile(path.join(input.workDir, 'output.json'), '{"ok":true}');
    input.onOutput('fake output');
    return { exitCode: 0, runtime: 'fake-codex', output: 'done' };
  }
}
const config: TestConfig = { inputs: ['make output'], checks: { timeoutSeconds: 5, requiredFiles: ['output.json'], jsonFiles: ['output.json'] } };
const packageFiles = () => [textFile('SKILL.md', '---\nname: Report skill\ndescription: Makes a report\n---\n# Report\nRead [reference](references/input.txt).'), textFile('references/input.txt', 'reference body')];
async function waitFor(service: SkillService, id: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const run = service.getRun(id);
    if (!['queued', 'running'].includes(run.status)) return run;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('run did not finish');
}
async function withService(runtime: SkillRuntimePort, body: (service: SkillService, root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), 'omphalos-test-'));
  const service = new SkillService({ root, runtime });
  try { await body(service, root); } finally { service.close(); await rm(root, { recursive: true, force: true }); }
}

test('阶梯分级权限：高等级自动覆盖低等级 Skill，等级规则与调级即时生效', async () => withService(new FakeRuntime(), async (service, root) => {
  const auth = new AuthService(path.join(root, 'omphalos.sqlite'));
  try {
    auth.setup('管理员', 'admin-secret-password');
    const l1 = auth.createMember('user1', '一级成员', 'user1-secret-password', 1);
    const l2 = auth.createMember('user2', '二级成员', 'user2-secret-password', 2);
    const l3 = auth.createMember('user3', '三级成员', 'user3-secret-password', 3);
    assert.equal(l1.accessLevel, 1); assert.equal(l1.canSubmit, false);
    assert.equal(l2.accessLevel, 2); assert.equal(l2.canSubmit, true);
    assert.equal(l3.accessLevel, 3); assert.equal(l3.canSubmit, true);

    service.createSkill({ key: 'open-skill', name: '公开技能', description: '公开', minLevel: 0 });
    service.createSkill({ key: 'l1-skill', name: 'L1 技能', description: '一级及以上', minLevel: 1 });
    service.createSkill({ key: 'l2-skill', name: 'L2 技能', description: '二级及以上', minLevel: 2 });
    service.createSkill({ key: 'l3-skill', name: 'L3 技能', description: '三级专属', minLevel: 3 });

    assert.deepEqual(service.listSkills('', false, null).map((s) => s.key), ['open-skill']);
    assert.deepEqual(service.listSkills('', false, { id: l1.id, role: 'member', accessLevel: 1 }).map((s) => s.key).sort(), ['l1-skill', 'open-skill']);
    assert.deepEqual(service.listSkills('', false, { id: l2.id, role: 'member', accessLevel: 2 }).map((s) => s.key).sort(), ['l1-skill', 'l2-skill', 'open-skill']);
    assert.deepEqual(service.listSkills('', false, { id: l3.id, role: 'member', accessLevel: 3 }).map((s) => s.key).sort(), ['l1-skill', 'l2-skill', 'l3-skill', 'open-skill']);
    assert.deepEqual(service.listSkills('', false, { id: 'admin', role: 'admin', accessLevel: 3 }).map((s) => s.key).sort(), ['l1-skill', 'l2-skill', 'l3-skill', 'open-skill']);

    // 调整用户等级：L1 升级到 L3 后立即具备提交权限；修改等级规则后 L1 也可开启提交
    const promoted = auth.updateMemberLevel(l1.id, 3);
    assert.equal(promoted.accessLevel, 3);
    assert.equal(promoted.canSubmit, true);
    auth.updateLevelRules([{ level: 1, name: '入门', canSubmit: true }]);
    assert.equal(auth.updateMemberLevel(l1.id, 1).canSubmit, true);
    assert.equal(auth.levelRules().find((r) => r.level === 1)?.name, '入门');
  } finally {
    auth.close();
  }
}));

test('标签支持重命名同步，已绑定 Skill 的标签不可删除，解绑后允许删除', async () => withService(new FakeRuntime(), async (service) => {
  service.createTag('未绑定标签');
  service.createSkill({ key: 'tagged-skill', name: '带标签技能', description: '说明', tags: ['旧标签'] });
  assert.throws(() => service.deleteTag('旧标签'), /已绑定 1 个 Skill/);
  assert.throws(() => service.renameTag('旧标签', '未绑定标签'), /已存在/);
  assert.equal(service.renameTag('旧标签', '新标签'), '新标签');
  assert.deepEqual(service.getSkill('tagged-skill', true).tags, ['新标签']);
  assert.equal(service.listTags().includes('旧标签'), false);
  service.deleteTag('未绑定标签');
  assert.equal(service.listTags().includes('未绑定标签'), false);
  service.updateSkill('tagged-skill', { tags: [] });
  service.deleteTag('新标签');
  assert.equal(service.listTags().includes('新标签'), false);
}));

test('合集（Collection）默认为通用，支持创建、重命名同步、搜索，已绑定不可删除、空合集允许删除', async () => withService(new FakeRuntime(), async (service) => {
  assert.deepEqual(service.listCollections(), ['通用']);
  const general = service.createSkill({ key: 'general-skill', name: 'General', description: 'Default collection' });
  assert.equal(general.collection, '通用');
  const openai = service.createSkill({ key: 'openai-demo', name: 'OpenAI Demo', description: 'From OpenAI', collection: 'OpenAI', source: 'community' });
  assert.equal(openai.collection, 'OpenAI');
  assert.deepEqual(service.listCollections(), ['通用', 'OpenAI']);
  assert.equal(service.listSkills('OpenAI').some((item) => item.key === 'openai-demo'), true);
  service.updateSkill('general-skill', { collection: 'Anthropic' });
  assert.equal(service.getSkill('general-skill', true).collection, 'Anthropic');
  assert.throws(() => service.deleteCollection('通用'), /不可删除/);
  assert.throws(() => service.renameCollection('通用', '其他'), /不可重命名/);
  assert.throws(() => service.deleteCollection('Anthropic'), /已绑定 1 个 Skill/);
  assert.throws(() => service.renameCollection('Anthropic', 'OpenAI'), /已存在/);
  assert.equal(service.renameCollection('Anthropic', '研发部'), '研发部');
  assert.equal(service.getSkill('general-skill', true).collection, '研发部');
  service.updateSkill('general-skill', { collection: '通用' });
  service.deleteCollection('研发部');
  assert.deepEqual(service.listCollections(), ['通用', 'OpenAI']);
}));

test('运行时输入类型错误返回领域错误', async () => withService(new FakeRuntime(), async (service) => {
  const create = (input: unknown) => service.createSkill(input as Parameters<SkillService['createSkill']>[0]);
  assert.throws(() => create({ key: '无效 Key', name: '错误 key', description: '说明' }), /key 只能/);
  assert.throws(() => create({ key: 'valid-key', name: '名称', description: '说明', tags: '数据' }), /标签 必须是字符串列表/);
  assert.throws(() => create({ key: 'valid-key', name: '名称', description: '说明', ownerRef: 1 }), /负责人引用 必须是字符串/);
}));

test('ZIP 目录项合法且仍拒绝越界目录项', () => {
  const skill = strToU8('---\nname: Zip skill\ndescription: Zip package\n---\n# Zip\n');
  const valid = packageFromZip(zipSync({ 'SKILL.md': skill, 'resources/': new Uint8Array(), 'resources/example.txt': strToU8('body') }));
  assert.deepEqual([...valid.files.keys()], ['SKILL.md', 'resources/example.txt']);
  assert.throws(() => packageFromZip(zipSync({ 'SKILL.md': skill, '../': new Uint8Array() })), /不允许的包路径/);
});

test('批量目录导入保留多个 Skill 的相对文件结构并在路径非法时拒绝整批', async () => withService(new FakeRuntime(), async (service) => {
  const files = (name: string) => [
    { path: 'SKILL.md', bytes: strToU8(`---\nname: ${name}\ndescription: Imported skill\n---\n# ${name}\n`) },
    { path: 'references/guide.md', bytes: strToU8('guide') },
    { path: 'scripts/check.mjs', bytes: strToU8('export {};') },
  ];
  const imported = await service.importDirectoryBatch([
    { directory: 'legacy-folder/meeting-helper', files: files('Meeting helper') },
    { directory: 'legacy-folder/data-audit', files: files('Data audit') },
  ], { source: 'enterprise', tags: ['迁移导入', '文档工具'] });
  assert.deepEqual(imported.map((item) => item.key), ['meeting-helper', 'data-audit']);
  assert.deepEqual(service.getSkill('meeting-helper', true).tags, ['迁移导入', '文档工具']);
  assert.deepEqual(service.listPackageFiles('meeting-helper', '1.0.0', true).map((item) => item.path).sort(), ['SKILL.md', 'references/guide.md', 'scripts/check.mjs']);
  await assert.rejects(() => service.importDirectoryBatch([{ directory: 'legacy-folder/meeting-helper', files: files('Duplicate') }]), /key “meeting-helper” 已存在/);
  await assert.rejects(() => service.importDirectoryBatch([
    { directory: 'legacy-folder/new-valid-skill', files: files('Valid') },
    { directory: 'legacy-folder/unsafe-skill', files: [{ path: '../outside.txt', bytes: strToU8('no') }, ...files('Unsafe')] },
  ]), /不允许的包路径/);
  assert.throws(() => service.getSkill('new-valid-skill', true), /不存在/);
}));

test('最外层目录分组将根级 Skill 或一级子 Skill 整体保留，不拆分嵌套 SKILL.md', () => {
  const entries = (paths: string[]) => paths.map((path) => ({ path, bytes: new Uint8Array([1]) }));
  const children = groupSkillDirectoryEntries(entries([
    'team-skills/writing/SKILL.md',
    'team-skills/writing/references/guide.md',
    'team-skills/writing/references/examples/nested/SKILL.md',
    'team-skills/data/SKILL.md',
    'team-skills/data/scripts/check.mjs',
  ]));
  assert.deepEqual(children.map(({ directory }) => directory), ['team-skills/writing', 'team-skills/data']);
  assert.ok(children[0]?.files.some(({ path }) => path === 'references/examples/nested/SKILL.md'));
  assert.equal(children[0]?.files.length, 3);
  const root = groupSkillDirectoryEntries(entries([
    'single-skill/SKILL.md',
    'single-skill/references/another-skill/SKILL.md',
    'single-skill/assets/example.json',
  ]));
  assert.equal(root.length, 1);
  assert.equal(root[0]?.directory, 'single-skill');
  assert.equal(root[0]?.files.length, 3);
  const nestedFallback = groupSkillDirectoryEntries(entries([
    'workspace/team-a/skill-1/SKILL.md',
    'workspace/team-a/skill-1/references/examples/demo/SKILL.md',
    'workspace/team-b/skill-2/SKILL.md',
    'workspace/team-b/skill-2/scripts/run.sh',
  ]));
  assert.deepEqual(nestedFallback.map(({ directory }) => directory), ['workspace/team-a/skill-1', 'workspace/team-b/skill-2']);
  assert.ok(nestedFallback[0]?.files.some(({ path }) => path === 'references/examples/demo/SKILL.md'));
  assert.equal(nestedFallback[0]?.files.length, 2);
  assert.deepEqual(groupSkillDirectoryEntries(entries(['empty-folder/README.md'])), []);
  assert.throws(() => groupSkillDirectoryEntries(entries(['first/SKILL.md', 'second/SKILL.md'])), /单个最外层文件夹/);
});

test('包校验、唯一约束、审批、哈希下载与重启恢复', async () => withService(new FakeRuntime(), async (service, root) => {
  service.createSkill({ key: 'report-skill', name: '报告', description: '生成报告', tags: ['数据'] });
  await assert.rejects(() => service.createVersion('report-skill', { version: '1.0.0', files: [textFile('../SKILL.md', 'x')] }), DomainError);
  const first = await service.createVersion('report-skill', { version: '1.0.0', files: packageFiles(), testConfig: config });
  assert.equal(path.isAbsolute(first.packagePath), true);
  await assert.rejects(() => service.createVersion('report-skill', { version: '1.0.0', files: packageFiles() }), DomainError);
  assert.throws(() => service.download('report-skill'), DomainError);
  assert.throws(() => service.download('report-skill', '1.0.0'), /尚未审批/);
  service.approveSkill('report-skill');
  assert.equal(service.download('report-skill', '1.0.0').version.packageHash, first.packageHash);
  assert.equal('packagePath' in service.getSkill('report-skill').versions[0]!, false);
  const run = await waitFor(service, service.startTest('report-skill', '1.0.0').id);
  assert.equal(run.status, 'passed');
  assert.equal(service.download('report-skill').version.version, '1.0.0');
  const second = await service.createVersion('report-skill', { files: packageFiles() });
  assert.equal(second.version, '1.0.1');
  assert.equal(second.approvalStatus, 'pending');
  assert.equal(service.download('report-skill').version.version, '1.0.0');
  service.approveVersion('report-skill', '1.0.1');
  assert.equal(service.download('report-skill').version.version, '1.0.1');
  const major = await service.createVersion('report-skill', { version: '2.0.0', files: packageFiles() });
  assert.equal(major.approvalStatus, 'pending');
  assert.equal(service.download('report-skill').version.version, '1.0.1');
  assert.throws(() => service.download('report-skill', '2.0.0'), /尚未审批/);
  service.approveVersion('report-skill', '2.0.0');
  assert.equal(service.download('report-skill').version.version, '2.0.0');
  assert.equal(service.download('report-skill', '1.0.0').version.packageHash, first.packageHash);
  const hash = service.download('report-skill').version.packageHash;
  const database = new DatabaseSync(path.join(root, 'omphalos.sqlite'));
  database.prepare('UPDATE skill_versions SET package_path=? WHERE version=?').run('packages/report-skill/1.0.0.zip', '1.0.0');
  database.close();
  const restarted = new SkillService({ root, runtime: new FakeRuntime() });
  assert.equal(restarted.download('report-skill').version.packageHash, hash);
  assert.equal(restarted.download('report-skill', '1.0.0').version.packageHash, first.packageHash);
  restarted.close();
}));

test('版本级审批与驳回、待审队列、版本 Diff 与删除 Skill', async () => withService(new FakeRuntime(), async (service, root) => {
  service.createSkill({ key: 'review-flow', name: '审核流程', description: '版本审核测试', tags: ['开发'] });
  await service.createVersion('review-flow', { version: '1.0.0', changelog: '首版发布', actorRef: 'member-1', files: packageFiles() });
  assert.equal(service.listPendingReviews().length, 1);
  assert.equal(service.listPendingReviews()[0]?.version.version, '1.0.0');
  assert.equal(service.listPendingReviews()[0]?.baseVersion, null);

  service.approveVersion('review-flow', '1.0.0', 'admin');
  assert.equal(service.listPendingReviews().length, 0);
  assert.equal(service.download('review-flow').version.version, '1.0.0');

  const preview = await service.previewDiff('review-flow', {
    baseVersion: '1.0.0',
    files: [textFile('references/input.txt', 'updated reference body'), textFile('scripts/new.py', 'print(1)')],
  });
  assert.deepEqual(preview.summary, { added: 1, modified: 1, removed: 0, unchanged: 1 });
  assert.equal(service.getSkill('review-flow', true).versions.length, 1);

  await service.createVersion('review-flow', {
    version: '1.1.0',
    baseVersion: '1.0.0',
    changelog: '更新参考并新增脚本',
    actorRef: 'member-1',
    files: [textFile('references/input.txt', 'updated reference body'), textFile('scripts/new.py', 'print(1)')],
  });
  assert.equal(service.download('review-flow').version.version, '1.0.0');
  assert.throws(() => service.download('review-flow', '1.1.0'), /尚未审批/);
  assert.equal(service.getSkill('review-flow', false).versions.map((v) => v.version).join(','), '1.0.0');
  assert.equal(service.getSkill('review-flow', true).pendingVersion, '1.1.0');

  const diff = service.diffVersions('review-flow', '1.1.0');
  assert.equal(diff.fromVersion, '1.0.0');
  assert.deepEqual(diff.summary, { added: 1, modified: 1, removed: 0, unchanged: 1 });
  assert.equal(diff.files.find((f) => f.path === 'references/input.txt')?.oldContent, 'reference body');
  assert.equal(diff.files.find((f) => f.path === 'references/input.txt')?.newContent, 'updated reference body');

  assert.throws(() => service.rejectVersion('review-flow', '1.1.0', 'admin', '   '), /请填写驳回原因/);
  const afterReject = service.rejectVersion('review-flow', '1.1.0', 'admin', '脚本缺少参数校验');
  assert.equal(afterReject.versions.find((v) => v.version === '1.1.0')?.approvalStatus, 'rejected');
  assert.equal(afterReject.versions.find((v) => v.version === '1.1.0')?.reviewNote, '脚本缺少参数校验');
  assert.equal(service.download('review-flow').version.version, '1.0.0');
  assert.equal(service.listPendingReviews().length, 0);

  await service.deleteSkill('review-flow');
  assert.throws(() => service.getSkill('review-flow', true), /不存在/);
  await assert.rejects(() => access(path.join(root, 'packages', 'review-flow')));
}));

test('新版本从 1.0.0 开始递增，审批中的 Skill 可浏览但不可下载', async () => withService(new FakeRuntime(), async (service) => {
  service.createSkill({ key: 'visible-skill', name: '可浏览', description: '等待审批' });
  const first = await service.createVersion('visible-skill', { files: packageFiles() });
  assert.equal(first.version, '1.0.0');
  const pending = service.getSkill('visible-skill');
  assert.equal(pending.approvalStatus, 'pending');
  assert.deepEqual(pending.versions.map((version) => version.version), ['1.0.0']);
  assert.equal(service.listSkills().some((skill) => skill.key === 'visible-skill'), true);
  assert.ok(service.listPackageFiles('visible-skill', '1.0.0').some((file) => file.path === 'SKILL.md'));
  assert.match(service.readPackageFile('visible-skill', '1.0.0', 'SKILL.md'), /Report/);
  assert.throws(() => service.download('visible-skill', '1.0.0'), /尚未审批/);
  await assert.rejects(() => service.createVersion('visible-skill', { files: packageFiles() }), /待审批版本/);
  service.approveVersion('visible-skill', '1.0.0', 'admin');
  const next = await service.createVersion('visible-skill', { files: packageFiles() });
  assert.equal(next.version, '1.0.1');
  assert.equal(next.approvalStatus, 'pending');
}));

test('下架保留目录和版本，但关闭下载；可重新审批', async () => withService(new FakeRuntime(), async (service) => {
  service.createSkill({ key: 'web-unpublish-check', name: '下架检查', description: 'Web 流程检查' });
  await service.createVersion('web-unpublish-check', { files: packageFiles() });
  service.approveSkill('web-unpublish-check');
  assert.equal(service.getSkill('web-unpublish-check').approvalStatus, 'approved');
  const pending = service.unpublishSkill('web-unpublish-check');
  assert.equal(pending.approvalStatus, 'pending');
  assert.equal(service.getSkill('web-unpublish-check').versions.length, 1);
  assert.equal(service.listSkills().some((skill) => skill.key === 'web-unpublish-check'), true);
  assert.throws(() => service.download('web-unpublish-check'), /尚未审批/);
  assert.equal(service.approveSkill('web-unpublish-check').approvalStatus, 'approved');
}));

test('新版本一律进入待审批，审批通过时由管理员定版并保持包哈希不变', async () => withService(new FakeRuntime(), async (service, root) => {
  service.createSkill({ key: 'semver-policy', name: '审批定版', description: '审批时确定版本号' });
  await assert.rejects(() => service.createVersion('semver-policy', { version: '1.0', files: packageFiles() }), /三位语义化/);

  const initial = await service.createVersion('semver-policy', { version: '1.0.0', files: packageFiles() });
  assert.equal(initial.approvalStatus, 'pending');
  service.approveVersion('semver-policy', '1.0.0', 'admin');

  // 迭代提交自动生成暂定号 1.0.1 并进入待审批；存在待审版本时禁止重复发版
  const draft1 = await service.createVersion('semver-policy', { baseVersion: '1.0.0', files: [textFile('references/input.txt', 'minor feature')] });
  assert.equal(draft1.version, '1.0.1');
  assert.equal(draft1.approvalStatus, 'pending');
  assert.equal(service.download('semver-policy').version.version, '1.0.0');
  await assert.rejects(() => service.createVersion('semver-policy', { baseVersion: '1.0.0', files: [textFile('references/input.txt', 'blocked')] }), /待审批版本/);

  // 管理员审批时定版为 1.1.0（功能更新），包哈希保持一致且旧暂定号不残留
  service.approveVersion('semver-policy', '1.0.1', 'admin', '功能更新定版', '1.1.0');
  const dlMinor = service.download('semver-policy');
  assert.equal(dlMinor.version.version, '1.1.0');
  assert.equal(dlMinor.version.packageHash, draft1.packageHash);
  assert.throws(() => service.approveVersion('semver-policy', '1.1.0', 'admin', undefined, '1.2.0'), /不可更改/);

  // 再次迭代并由管理员定版为 2.0.0（重大改版），重启后可正常读取
  const draft2 = await service.createVersion('semver-policy', { baseVersion: '1.1.0', files: [textFile('references/input.txt', 'major rewrite')] });
  assert.equal(draft2.version, '1.1.1');
  assert.equal(draft2.approvalStatus, 'pending');
  service.approveVersion('semver-policy', '1.1.1', 'admin', undefined, '2.0.0');
  const reopened = new SkillService({ root, runtime: new FakeRuntime() });
  assert.equal(reopened.download('semver-policy').version.version, '2.0.0');
  assert.equal(reopened.download('semver-policy').version.packageHash, draft2.packageHash);
  reopened.close();
}));

test('成员提交支持单层包装 ZIP、.skill 包、纯文本 .skill 与文件夹并保留多标签', async () => withService(new FakeRuntime(), async (service) => {
  const wrappedZip = zipSync({
    'wrapped-skill/SKILL.md': strToU8('---\nname: Wrapped Skill\ndescription: Packed inside one folder\n---\n# Wrapped\n'),
    'wrapped-skill/references/doc.md': strToU8('ref body'),
    '__MACOSX/wrapped-skill/._SKILL.md': strToU8('mac meta'),
  });
  const fromZip = await service.submitZip({ fileName: 'wrapped-skill.zip', zip: wrappedZip, ownerRef: 'member-1', tags: ['开发', '文档'] });
  assert.equal(fromZip.key, 'wrapped-skill');
  assert.deepEqual(service.getSkill('wrapped-skill', true).tags, ['开发', '文档']);
  assert.deepEqual(service.listPackageFiles('wrapped-skill', '1.0.0', true).map((f) => f.path).sort(), ['SKILL.md', 'references/doc.md']);

  const skillArchive = zipSync({
    'claude-helper/SKILL.md': strToU8('---\nname: Claude Helper\ndescription: Packaged .skill archive\n---\n# Claude Helper\n'),
    'claude-helper/scripts/run.mjs': strToU8('export {};'),
  });
  const fromSkillArchive = await service.submitZip({ fileName: 'claude-helper.skill', zip: skillArchive, ownerRef: 'member-1', tags: ['助手'] });
  assert.equal(fromSkillArchive.key, 'claude-helper');
  assert.deepEqual(service.listPackageFiles('claude-helper', '1.0.0', true).map((f) => f.path).sort(), ['SKILL.md', 'scripts/run.mjs']);

  const plainSkill = strToU8('---\nname: Plain Skill\ndescription: Single file .skill\n---\n# Plain Skill\n');
  const fromPlainSkill = await service.submitZip({ fileName: 'plain-helper.skill', zip: plainSkill, ownerRef: 'member-1' });
  assert.equal(fromPlainSkill.key, 'plain-helper');
  assert.deepEqual(service.listPackageFiles('plain-helper', '1.0.0', true).map((f) => f.path), ['SKILL.md']);

  await assert.rejects(() => service.submitZip({ fileName: 'broken.skill', zip: new Uint8Array([0, 1, 2, 3]), ownerRef: 'member-1' }), /无法读取 .skill/);

  const fromDir = await service.submitDirectory([
    { directory: 'my-folder', files: [{ path: 'SKILL.md', bytes: strToU8('---\nname: Dir Submit\ndescription: Submitted from folder\n---\n# Dir\n') }, { path: 'assets/data.json', bytes: strToU8('{}') }] },
  ], { ownerRef: 'member-2', tags: ['工具'] });
  assert.deepEqual(fromDir.map((item) => item.key), ['my-folder']);
  const dirSkill = service.getSkill('my-folder', true);
  assert.equal(dirSkill.ownerRef, 'member-2');
  assert.equal(dirSkill.approvalStatus, 'pending');
  assert.deepEqual(dirSkill.tags, ['工具']);
}));

test('成员 ZIP 提交会创建审批中的新 Skill，重复 key 不会覆盖已有内容', async () => withService(new FakeRuntime(), async (service) => {
  const zip = zipSync({ 'SKILL.md': strToU8('---\nname: Member Upload\ndescription: Submitted by member\n---\n# Member Upload\n') });
  const submitted = await service.submitZip({ fileName: 'member-upload.zip', zip, ownerRef: 'account-123', category: '运营' });
  assert.deepEqual({ key: submitted.key, version: submitted.version, created: submitted.created }, { key: 'member-upload', version: '1.0.0', created: true });
  const skill = service.getSkill('member-upload');
  assert.equal(skill.approvalStatus, 'pending');
  assert.equal(skill.ownerRef, 'account-123');
  assert.deepEqual(skill.tags, ['运营']);
  await assert.rejects(() => service.submitZip({ fileName: 'member-upload.zip', zip, ownerRef: 'account-456' }), /已存在/);
  assert.equal(service.getSkill('member-upload', true).versions.length, 1);
}));

test('管理员初始化、成员账号创建与独立登录、修改密码', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'omphalos-auth-'));
  const auth = new AuthService(path.join(root, 'omphalos.sqlite'));
  try {
    assert.equal(auth.setupRequired(), true);
    auth.setup('本机管理员', 'a-long-local-password');
    assert.equal(auth.setupRequired(), false);
    assert.equal(auth.login('admin', 'wrong-password'), null);
    const session = auth.login('admin', 'a-long-local-password');
    assert.ok(session);
    assert.equal(auth.session(session.session)?.name, '本机管理员');
    const account = auth.createMember('member.one', '成员一', 'another-local-password');
    assert.equal(account.role, 'member');
    const memberLogin = auth.login('member.one', 'another-local-password');
    assert.equal(memberLogin?.profile.role, 'member');
    assert.equal(auth.accounts().length, 1);
    auth.resetMemberPassword(account.id, 'reset-local-password');
    assert.equal(auth.login('member.one', 'another-local-password'), null);
    assert.equal(auth.session(memberLogin?.session)?.id ?? null, null);
    const afterReset = auth.login('member.one', 'reset-local-password');
    assert.ok(afterReset);
    auth.removeMember(account.id);
    assert.equal(auth.accounts().length, 0);
    assert.equal(auth.login('member.one', 'reset-local-password'), null);
    assert.equal(auth.session(afterReset.session), null);
    auth.updateProfile(session.profile.id, 'a-long-local-password', 'SkillHub 管理员', 'a-new-local-password');
    assert.equal(auth.login('admin', 'a-long-local-password'), null);
    assert.equal(auth.login('admin', 'a-new-local-password')?.profile.name, 'SkillHub 管理员');
  } finally { auth.close(); await rm(root, { recursive: true, force: true }); }
});

test('试跑失败、超时、运行时不可用都会保存真实失败结果', async () => {
  for (const mode of ['fail', 'timeout', 'unavailable'] as const) await withService(new FakeRuntime(mode), async (service) => {
    service.createSkill({ key: `case-${mode}`, name: mode, description: mode });
    await service.createVersion(`case-${mode}`, { version: '1.0.0', files: packageFiles(), testConfig: config });
    const run = await waitFor(service, service.startTest(`case-${mode}`, '1.0.0').id);
    assert.equal(run.status, 'failed');
    if (mode === 'unavailable') assert.equal(run.runtime, 'codex-cli-unavailable');
    assert.throws(() => service.release(`case-${mode}`, '1.0.0', 'stable', {}), DomainError);
  });
});

test('修改检查配置后，旧通过结果不可用于正式发布', async () => withService(new FakeRuntime(), async (service) => {
  service.createSkill({ key: 'config-skill', name: '配置', description: '配置快照' });
  await service.createVersion('config-skill', { version: '1.0.0', files: packageFiles(), testConfig: config });
  const pass = await waitFor(service, service.startTest('config-skill', '1.0.0').id);
  assert.equal(pass.status, 'passed');
  service.updateTestConfig('config-skill', '1.0.0', { ...config, checks: { ...config.checks, requiredFiles: ['another.json'] } });
  assert.throws(() => service.release('config-skill', '1.0.0', 'stable', {}), DomainError);
}));

test('运行中的试跑可取消并清理工作目录', async () => {
  let markStarted: (() => void) | undefined;
  let finishRun: ((result: { exitCode: number; runtime: string; output: string }) => void) | undefined;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const runtime: SkillRuntimePort = {
    run: async () => new Promise((resolve) => { finishRun = resolve; markStarted?.(); }),
    cancel: () => finishRun?.({ exitCode: 143, runtime: 'fake-codex', output: 'terminated' }),
  };
  await withService(runtime, async (service, root) => {
    service.createSkill({ key: 'cancel-run', name: '取消', description: '取消运行' });
    await service.createVersion('cancel-run', { version: '1.0.0', files: packageFiles(), testConfig: config });
    const run = service.startTest('cancel-run', '1.0.0');
    await started;
    assert.equal(service.getRun(run.id).status, 'running');
    assert.equal(service.cancelRun(run.id).status, 'cancelled');
    await new Promise((resolve) => setTimeout(resolve, 30));
    const cancelled = service.getRun(run.id);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.artifactRef, null);
    const entries = await import('node:fs/promises').then(({ readdir }) => readdir(path.join(root, 'runs')));
    assert.deepEqual(entries, []);
  });
});
