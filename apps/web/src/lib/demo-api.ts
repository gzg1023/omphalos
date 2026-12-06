import type {
  AccessLevel,
  AccessLevelRule,
  PendingVersionReview,
  PersonalTokenView,
  ServiceBindingSummary,
  Skill,
  SkillMinLevel,
  SkillSource,
  SkillView,
  UsageEventKind,
  UsageEventView,
  UsageStatsResponse,
  VersionDiffResult,
  VersionView,
} from '@omphalos/contracts';
import type { AccountSummary, AdminProfile } from '../api';

interface DemoPackageFile {
  path: string;
  content: string;
}

const nowIso = (offsetMinutes = 0): string =>
  new Date(Date.now() - offsetMinutes * 60_000).toISOString();

let currentProfile: AdminProfile | null = {
  id: 'demo-admin',
  username: 'admin',
  name: '管理员',
  role: 'admin',
  accessLevel: 3,
  accessLevelName: '核心',
  canSubmit: true,
};

let demoToken: PersonalTokenView = {
  id: 'tok-demo-1',
  name: '默认个人 Token',
  prefix: 'skh_demo_9f2a',
  token: 'skh_demo_9f2a4b8c1d3e5f708192a3b4c5d6e7f8',
  scopes: ['skillhub:read'],
  expiresAt: null,
  createdAt: nowIso(60 * 24 * 3),
  lastUsedAt: nowIso(8),
};

let demoRules: AccessLevelRule[] = [
  { level: 1, name: '基础', canSubmit: false },
  { level: 2, name: '进阶', canSubmit: true },
  { level: 3, name: '核心', canSubmit: true },
];

let demoAccounts: AccountSummary[] = [
  { id: 'u-1', username: 'alice', name: '张敏', role: 'member', accessLevel: 3, accessLevelName: '核心', canSubmit: true, createdAt: nowIso(60 * 24 * 12) },
  { id: 'u-2', username: 'bob', name: '李浩', role: 'member', accessLevel: 2, accessLevelName: '进阶', canSubmit: true, createdAt: nowIso(60 * 24 * 8) },
  { id: 'u-3', username: 'carol', name: '王雪', role: 'member', accessLevel: 1, accessLevelName: '基础', canSubmit: false, createdAt: nowIso(60 * 24 * 4) },
];

let demoCollections = ['通用', 'Anthropic', 'OpenAI', '研发效率'];
let demoTags = ['AI 与 Agent', '开发部署', '可视化学习', '设计创意', '效率协作'];

const makeVersion = (
  id: string,
  version: string,
  changelog: string,
  approvalStatus: 'approved' | 'pending' | 'rejected',
  offsetMinutes: number,
  createdByName = '管理员',
  reviewNote: string | null = null,
): VersionView => ({
  id,
  skillId: 'sk-demo',
  version,
  changelog,
  packageHash: `sha256-demo-${id}`,
  createdAt: nowIso(offsetMinutes),
  createdBy: 'demo-admin',
  createdByName,
  approvalStatus,
  reviewedBy: approvalStatus === 'approved' ? '管理员' : null,
  reviewedAt: approvalStatus === 'approved' ? nowIso(offsetMinutes - 5) : null,
  reviewNote,
});

let demoSkills: SkillView[] = [
  {
    id: 'sk-1',
    key: 'product-prd-helper',
    name: '产品 PRD 结构化助手',
    description: '根据零散工作记录自动整理结构化周报与 PRD 文档，支持 KPI 指标对照与自动格式化脚本。',
    collection: '通用',
    tags: ['效率协作'],
    source: 'enterprise',
    minLevel: 0,
    ownerRef: 'demo-admin',
    approvalStatus: 'approved',
    defaultVersion: '1.0.1',
    latestVersion: '1.0.1',
    pendingVersion: null,
    downloadCount: 42,
    createdAt: nowIso(60 * 24 * 10),
    updatedAt: nowIso(120),
    versions: [
      makeVersion('v-101', '1.0.1', '补充 KPI 指标对齐模板与输出校验脚本', 'approved', 120),
      makeVersion('v-100', '1.0.0', '初始版本上线', 'approved', 60 * 24 * 10),
    ],
  },
  {
    id: 'sk-2',
    key: 'meeting-notes-v1-0-0',
    name: '会议纪要与待办提取',
    description: '将口语化会议转录整理为结构化纪要，新增飞书/企微群发卡片格式与待办追踪表。',
    collection: '通用',
    tags: ['AI 与 Agent'],
    source: 'enterprise',
    minLevel: 0,
    ownerRef: 'u-1',
    approvalStatus: 'approved',
    defaultVersion: '1.1.0',
    latestVersion: '1.1.0',
    pendingVersion: null,
    downloadCount: 31,
    createdAt: nowIso(60 * 24 * 9),
    updatedAt: nowIso(60 * 5),
    versions: [
      makeVersion('v-201', '1.1.0', '支持飞书与企微卡片格式导出', 'approved', 60 * 5, '张敏'),
      makeVersion('v-200', '1.0.0', '首版发布', 'approved', 60 * 24 * 9, '张敏'),
    ],
  },
  {
    id: 'sk-3',
    key: 'visual-learning',
    name: '交互式可视化原理讲解器',
    description: '构建动画式可视化讲解内容，用于阐释任何包含交互部件或按顺序推进步骤的主题工作原理与演进过程。',
    collection: '通用',
    tags: ['设计创意', '可视化学习'],
    source: 'enterprise',
    minLevel: 0,
    ownerRef: 'demo-admin',
    approvalStatus: 'approved',
    defaultVersion: '1.0.1',
    latestVersion: '1.0.1',
    pendingVersion: null,
    downloadCount: 28,
    createdAt: nowIso(60 * 24 * 7),
    updatedAt: nowIso(60 * 14),
    versions: [
      makeVersion('v-301', '1.0.1', '优化交互探索器分步状态校验规范', 'approved', 60 * 14),
      makeVersion('v-300', '1.0.0', '初始上线', 'approved', 60 * 24 * 7),
    ],
  },
  {
    id: 'sk-4',
    key: 'webapp-testing',
    name: '本地 Web 应用自动化测试',
    description: '使用 Playwright 与本地 Web 应用交互并开展测试的工具包，内置多服务生命周期辅助脚本。',
    collection: 'Anthropic',
    tags: ['开发部署'],
    source: 'community',
    minLevel: 0,
    ownerRef: 'demo-admin',
    approvalStatus: 'approved',
    defaultVersion: '1.0.1',
    latestVersion: '1.0.1',
    pendingVersion: null,
    downloadCount: 64,
    createdAt: nowIso(60 * 24 * 14),
    updatedAt: nowIso(60 * 24 * 2),
    versions: [
      makeVersion('v-401', '1.0.1', '中文版汉化：翻译 SKILL.md，保留原始英文', 'approved', 60 * 24 * 2),
      makeVersion('v-400', '1.0.0', '从 Anthropic 官方仓库导入', 'approved', 60 * 24 * 14),
    ],
  },
  {
    id: 'sk-5',
    key: 'security-review-assistant',
    name: '安全编码最佳实践与审查',
    description: '覆盖 SQL 注入、XSS、路径穿越与凭据泄露的自动化静态核对清单与修复建议。',
    collection: '研发效率',
    tags: ['开发部署'],
    source: 'enterprise',
    minLevel: 1,
    ownerRef: 'u-2',
    approvalStatus: 'approved',
    defaultVersion: '1.0.0',
    latestVersion: '1.0.1',
    pendingVersion: '1.0.1',
    downloadCount: 19,
    createdAt: nowIso(60 * 24 * 6),
    updatedAt: nowIso(45),
    versions: [
      makeVersion('v-501', '1.0.1', '新增 Node 22 路径边界检查规则与测试用例', 'pending', 45, '李浩'),
      makeVersion('v-500', '1.0.0', '首版发布', 'approved', 60 * 24 * 6, '李浩'),
    ],
  },
  {
    id: 'sk-6',
    key: 'figma-to-production',
    name: 'Figma 设计稿转生产代码',
    description: '提取 Figma 节点树、Token 与组件映射，按团队规范生成可维护的 Vue / React 组件。',
    collection: 'OpenAI',
    tags: ['设计创意', '开发部署'],
    source: 'community',
    minLevel: 0,
    ownerRef: 'demo-admin',
    approvalStatus: 'approved',
    defaultVersion: '1.2.0',
    latestVersion: '1.2.0',
    pendingVersion: null,
    downloadCount: 53,
    createdAt: nowIso(60 * 24 * 11),
    updatedAt: nowIso(60 * 36),
    versions: [
      makeVersion('v-600', '1.2.0', '同步社区最新规范', 'approved', 60 * 36),
    ],
  },
];

const demoFilesMap: Record<string, DemoPackageFile[]> = {
  'webapp-testing': [
    {
      path: 'SKILL.md',
      content: `---
name: 本地 Web 应用自动化测试
description: 使用 Playwright 与本地 Web 应用交互并开展测试的工具包。
---

# Web 应用测试

要测试本地 Web 应用，请编写原生 Python Playwright 脚本。

## 可用的辅助脚本

- \`scripts/with_server.py\` - 管理服务器生命周期（支持同时管理多个服务器）

请务必先带 \`--help\` 运行脚本以查看用法。在尝试直接运行脚本并确认确实完全需要自定义方案之前，**不要**阅读脚本源码。

## 决策树：选择测试方案

\`\`\`text
用户任务 -> 是否为静态 HTML？
  ├─ 是 -> 直接读取 HTML 文件以识别选择器
  │     ├─ 成功 -> 使用选择器编写 Playwright 脚本
  │     └─ 失败/不完整 -> 按动态应用处理（见下方）
  └─ 否（动态 Web 应用）-> 服务器是否已在运行？
        ├─ 否 -> 运行: python scripts/with_server.py --help
        └─ 是 -> 先侦察再行动：
              1. 导航至页面并等待 networkidle
              2. 截图或检查 DOM
              3. 根据渲染后的状态识别选择器
              4. 使用发现的选择器执行操作
\`\`\``,
    },
    {
      path: 'scripts/with_server.py',
      content: `#!/usr/bin/env python3
"""Manage local dev server lifecycle while running Playwright tests."""
import argparse
import subprocess
import time

def main() -> None:
    parser = argparse.ArgumentParser(description="Start server, run test command, then stop.")
    parser.add_argument("--server", required=True, help="Server start command")
    parser.add_argument("--port", type=int, required=True, help="Port to wait on")
    parser.add_argument("cmd", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    print(f"Starting server on port {args.port}: {args.server}")
    time.sleep(0.2)

if __name__ == "__main__":
    main()
`,
    },
    {
      path: 'references/checklist.md',
      content: `# Playwright 侦察清单\n\n1. 等待 \`networkidle\` 状态。\n2. 优先使用语义化角色选择器（\`get_by_role\`）。\n3. 断言真实渲染内容而非内部实现。\n`,
    },
  ],
  'product-prd-helper': [
    {
      path: 'SKILL.md',
      content: `---\nname: 产品 PRD 结构化助手\ndescription: 根据零散工作记录自动整理结构化周报与 PRD 文档，支持 KPI 指标对照与自动格式化脚本。\n---\n\n# 产品 PRD 结构化助手\n\n将零散的访谈纪要、需求草稿或周报记录自动整理为标准 PRD 结构：\n\n1. 背景与目标\n2. 核心用户路径\n3. KPI 衡量指标\n4. 边界与风险说明\n`,
    },
    {
      path: 'references/template.md',
      content: `# 标准 PRD 模板\n\n## 1. 背景\n\n## 2. 需求范围\n\n## 3. 验收标准\n`,
    },
  ],
  'meeting-notes-v1-0-0': [
    {
      path: 'SKILL.md',
      content: `---\nname: 会议纪要与待办提取\ndescription: 将口语化会议转录整理为结构化纪要，新增飞书/企微群发卡片格式与待办追踪表。\n---\n\n# 会议纪要与待办提取\n\n- 自动识别决策结论、悬而未决事项与负责人（Owner）。\n- 输出支持 Markdown 表格及飞书/企微消息卡片。\n`,
    },
  ],
  'visual-learning': [
    {
      path: 'SKILL.md',
      content: `---\nname: 交互式可视化原理讲解器\ndescription: 构建动画式可视化讲解内容，用于阐释任何包含交互部件或按顺序推进步骤的主题工作原理与演进过程。\n---\n\n# 可视化学习讲解器\n\n目标不是套用某种固定格式，而是让学习者通过**观看事物如何运作**来真正理解主题。\n\n## 三项必选原则\n\n- **准确性**：画面中传授的每一项事实，都必须有实际查阅过的资料来源作为依据。\n- **方案先行**：在构建任何内容之前，先提出备选方案并列出资料来源。\n- **独立审查**：每完成一个部分的构建后，检查对齐、状态同步与边界条件。\n`,
    },
  ],
  'security-review-assistant': [
    {
      path: 'SKILL.md',
      content: `---\nname: 安全编码最佳实践与审查\ndescription: 覆盖 SQL 注入、XSS、路径穿越与凭据泄露的自动化静态核对清单与修复建议。\n---\n\n# 安全编码审查\n\n在提交 PR 或发布版本前，逐项核对以下高危边界：\n\n- 所有 SQL 查询必须使用参数化绑定\n- 禁止在仓库或日志中输出明文 Token / Secret\n- 上传与解压路径必须做规范化校验，拒绝 \`..\` 穿越\n`,
    },
  ],
  'figma-to-production': [
    {
      path: 'SKILL.md',
      content: `---\nname: Figma 设计稿转生产代码\ndescription: 提取 Figma 节点树、Token 与组件映射，按团队规范生成可维护的 Vue / React 组件。\n---\n\n# Figma 设计稿转生产代码\n\n1. 先读取页面设计 Token（圆角、字号、间距栅格）\n2. 优先复用项目已有基础组件\n3. 输出后核对桌面端与窄屏断点布局\n`,
    },
  ],
};

let demoUsageEvents: UsageEventView[] = [
  { id: 'ev-1', createdAt: nowIso(4), durationMs: 14, payloadBytes: 2480, clientName: 'WorkBuddy', kind: 'mcp_search', toolName: 'search_skills', accountId: 'demo-admin', accountName: '管理员', username: 'admin', skillKey: null, version: null, status: 'ok', detail: 'limit=50, total=6' },
  { id: 'ev-2', createdAt: nowIso(8), durationMs: 22, payloadBytes: 4120, clientName: 'Claude Code', kind: 'mcp_get_skill', toolName: 'get_skill', accountId: 'u-1', accountName: '张敏', username: 'alice', skillKey: 'webapp-testing', version: '1.0.1', status: 'ok', detail: null },
  { id: 'ev-3', createdAt: nowIso(15), durationMs: 9, payloadBytes: 680, clientName: 'Claude Code', kind: 'mcp_read_file', toolName: 'read_skill_file', accountId: 'u-1', accountName: '张敏', username: 'alice', skillKey: 'webapp-testing', version: '1.0.1', status: 'ok', detail: 'scripts/with_server.py' },
  { id: 'ev-4', createdAt: nowIso(32), durationMs: 41, payloadBytes: 18432, clientName: 'Browser', kind: 'download', toolName: 'download_package', accountId: 'u-2', accountName: '李浩', username: 'bob', skillKey: 'figma-to-production', version: '1.2.0', status: 'ok', detail: null },
  { id: 'ev-5', createdAt: nowIso(75), durationMs: 18, payloadBytes: 3890, clientName: 'Codex', kind: 'mcp_get_skill', toolName: 'get_skill', accountId: 'demo-admin', accountName: '管理员', username: 'admin', skillKey: 'visual-learning', version: '1.0.1', status: 'ok', detail: null },
];

const getFiles = (key: string): DemoPackageFile[] =>
  demoFilesMap[key] ?? [
    {
      path: 'SKILL.md',
      content: `---\nname: ${key}\ndescription: Demo skill package.\n---\n\n# ${key}\n`,
    },
  ];

const findSkill = (key: string): SkillView => {
  const found = demoSkills.find((s) => s.key === key);
  if (!found) throw new Error(`Skill "${key}" not found.`);
  return found;
};

export const demoApi = {
  authStatus: async (): Promise<{ setupRequired: boolean; profile: AdminProfile | null }> => ({
    setupRequired: false,
    profile: currentProfile,
  }),
  setupAdmin: async (name: string): Promise<{ profile: AdminProfile }> => {
    currentProfile = { id: 'demo-admin', username: 'admin', name: name || '管理员', role: 'admin', accessLevel: 3, accessLevelName: '核心', canSubmit: true };
    return { profile: currentProfile };
  },
  login: async (username: string): Promise<{ profile: AdminProfile }> => {
    currentProfile = { id: 'demo-admin', username: username || 'admin', name: username === 'admin' ? '管理员' : username, role: 'admin', accessLevel: 3, accessLevelName: '核心', canSubmit: true };
    return { profile: currentProfile };
  },
  logout: async (): Promise<{ ok: boolean }> => {
    currentProfile = null;
    return { ok: true };
  },
  updateProfile: async (_currentPassword: string, name: string): Promise<AdminProfile> => {
    if (!currentProfile) throw new Error('Not signed in');
    currentProfile = { ...currentProfile, name };
    return currentProfile;
  },
  myToken: async (): Promise<PersonalTokenView> => demoToken,
  rotateMyToken: async (): Promise<PersonalTokenView> => {
    demoToken = {
      ...demoToken,
      prefix: 'skh_demo_new1',
      token: `skh_demo_new1_${Math.random().toString(36).slice(2, 14)}`,
      createdAt: nowIso(0),
    };
    return demoToken;
  },
  myBindings: async (): Promise<ServiceBindingSummary[]> => [],
  listAccounts: async (): Promise<AccountSummary[]> => [...demoAccounts],
  listPublicTags: async (): Promise<string[]> => [...demoTags],
  listTags: async (): Promise<string[]> => [...demoTags],
  createTag: async (name: string): Promise<{ name: string }> => {
    if (!demoTags.includes(name)) demoTags = [...demoTags, name];
    return { name };
  },
  renameTag: async (oldName: string, name: string): Promise<{ name: string }> => {
    demoTags = demoTags.map((t) => (t === oldName ? name : t));
    demoSkills = demoSkills.map((s) => ({ ...s, tags: s.tags.map((t) => (t === oldName ? name : t)) }));
    return { name };
  },
  deleteTag: async (name: string): Promise<{ ok: boolean }> => {
    demoTags = demoTags.filter((t) => t !== name);
    return { ok: true };
  },
  listPublicCollections: async (): Promise<string[]> => [...demoCollections],
  listCollections: async (): Promise<string[]> => [...demoCollections],
  createCollection: async (name: string): Promise<{ name: string }> => {
    if (!demoCollections.includes(name)) demoCollections = [...demoCollections, name];
    return { name };
  },
  renameCollection: async (oldName: string, name: string): Promise<{ name: string }> => {
    demoCollections = demoCollections.map((c) => (c === oldName ? name : c));
    demoSkills = demoSkills.map((s) => (s.collection === oldName ? { ...s, collection: name } : s));
    return { name };
  },
  deleteCollection: async (name: string): Promise<{ ok: boolean }> => {
    demoCollections = demoCollections.filter((c) => c !== name);
    return { ok: true };
  },
  publicApprovalSettings: async () => ({ minorVersionApprovalRequired: true, adminVersionApprovalRequired: true }),
  versionApprovalSettings: async () => ({ minorVersionApprovalRequired: true, adminVersionApprovalRequired: true }),
  storageSettings: async () => ({
    path: '~/.omphalos (Demo In-Memory)',
    envOverride: false,
    skillCount: demoSkills.length,
    versionCount: demoSkills.reduce((sum, s) => sum + s.versions.length, 0),
    fileCount: 18,
    markdownCount: 8,
    packageBytes: 245_760,
    databaseBytes: 65_536,
    totalBytes: 311_296,
  }),
  pickStorageDir: async () => ({ cancelled: false, path: '/Volumes/MacMiniSSD/omphalos-data' }),
  updateStoragePath: async (targetPath: string, migrate: boolean) => ({
    path: targetPath.trim(),
    migrated: migrate,
    copiedFiles: migrate ? 18 : 0,
    requiresRestart: true,
  }),
  updateVersionApprovalSettings: async (minorVersionApprovalRequired: boolean) => ({ minorVersionApprovalRequired, adminVersionApprovalRequired: true }),
  listPublicLevels: async (): Promise<AccessLevelRule[]> => [...demoRules],
  listLevelRules: async (): Promise<AccessLevelRule[]> => [...demoRules],
  updateLevelRules: async (rules: AccessLevelRule[]): Promise<AccessLevelRule[]> => {
    demoRules = rules.map((r) => ({ ...r }));
    return [...demoRules];
  },
  createAccount: async (input: { username: string; name: string; password: string; accessLevel: AccessLevel }): Promise<AccountSummary> => {
    const rule = demoRules.find((r) => r.level === input.accessLevel) ?? demoRules[0]!;
    const created: AccountSummary = {
      id: `u-${Date.now()}`,
      username: input.username,
      name: input.name,
      role: 'member',
      accessLevel: input.accessLevel,
      accessLevelName: rule.name,
      canSubmit: rule.canSubmit,
      createdAt: nowIso(0),
    };
    demoAccounts = [created, ...demoAccounts];
    return created;
  },
  updateAccountLevel: async (id: string, accessLevel: AccessLevel): Promise<AccountSummary> => {
    const rule = demoRules.find((r) => r.level === accessLevel) ?? demoRules[0]!;
    demoAccounts = demoAccounts.map((a) => (a.id === id ? { ...a, accessLevel, accessLevelName: rule.name, canSubmit: rule.canSubmit } : a));
    return demoAccounts.find((a) => a.id === id)!;
  },
  resetAccountPassword: async (): Promise<{ ok: boolean }> => ({ ok: true }),
  resetAccountToken: async (): Promise<{ prefix: string; createdAt: string }> => ({ prefix: 'skh_demo_rst', createdAt: nowIso(0) }),
  removeAccount: async (id: string): Promise<{ ok: boolean }> => {
    demoAccounts = demoAccounts.filter((a) => a.id !== id);
    return { ok: true };
  },
  listSkills: async (q: string): Promise<SkillView[]> => {
    const query = q.trim().toLowerCase();
    return demoSkills.filter((s) => s.approvalStatus === 'approved' && (!query || [s.name, s.key, s.description, s.collection, ...s.tags].join(' ').toLowerCase().includes(query)));
  },
  listMySkills: async (q = ''): Promise<SkillView[]> => {
    const query = q.trim().toLowerCase();
    return demoSkills.filter((s) => !query || [s.name, s.key, s.description].join(' ').toLowerCase().includes(query));
  },
  submitSkill: async () => ({ key: 'demo-submitted-skill', version: '1.0.0', created: true, packageHash: 'sha256-demo' }),
  submitSkillDirectory: async () => [{ key: 'demo-submitted-skill', version: '1.0.0', created: true, packageHash: 'sha256-demo' }],
  listAdminSkills: async (q = ''): Promise<SkillView[]> => {
    const query = q.trim().toLowerCase();
    return demoSkills.filter((s) => !query || [s.name, s.key, s.description, s.collection, ...s.tags].join(' ').toLowerCase().includes(query));
  },
  listPendingReviews: async (): Promise<PendingVersionReview[]> =>
    demoSkills
      .filter((s) => s.pendingVersion)
      .map((s) => {
        const pending = s.versions.find((v) => v.approvalStatus === 'pending')!;
        return {
          skillKey: s.key,
          skillName: s.name,
          skillSource: s.source,
          skillCollection: s.collection,
          skillTags: s.tags,
          skillPublished: s.approvalStatus === 'approved',
          liveVersion: s.defaultVersion,
          baseVersion: s.defaultVersion,
          version: pending,
        };
      }),
  getSkill: async (key: string): Promise<SkillView> => findSkill(key),
  getAdminSkill: async (key: string): Promise<SkillView> => findSkill(key),
  diffVersions: async (key: string, to: string, from?: string | null): Promise<VersionDiffResult> => {
    const pkg = getFiles(key);
    return {
      skillKey: key,
      fromVersion: from ?? null,
      toVersion: to,
      summary: { added: 0, modified: 1, removed: 0, unchanged: Math.max(0, pkg.length - 1) },
      files: pkg.map((f, idx) => ({
        path: f.path,
        status: idx === 0 ? 'modified' : 'unchanged',
        previewable: true,
        oldSize: f.content.length,
        newSize: f.content.length,
        oldContent: idx === 0 ? f.content : undefined,
        newContent: f.content,
      })),
    };
  },
  getEvaluation: async () => null,
  evaluateSkill: async () => { throw new Error('演示模式不支持 AI 分析。'); },
  listPackageFiles: async (key: string): Promise<Array<{ path: string; size: number; previewable: boolean }>> =>
    getFiles(key).map((f) => ({ path: f.path, size: f.content.length, previewable: true })),
  listAdminPackageFiles: async (key: string): Promise<Array<{ path: string; size: number; previewable: boolean }>> =>
    getFiles(key).map((f) => ({ path: f.path, size: f.content.length, previewable: true })),
  readPackageFile: async (key: string, _version: string, file: string): Promise<{ path: string; content: string }> => {
    const found = getFiles(key).find((f) => f.path === file);
    if (!found) throw new Error(`File "${file}" not found.`);
    return { path: found.path, content: found.content };
  },
  readAdminPackageFile: async (key: string, _version: string, file: string): Promise<{ path: string; content: string }> => {
    const found = getFiles(key).find((f) => f.path === file);
    if (!found) throw new Error(`File "${file}" not found.`);
    return { path: found.path, content: found.content };
  },
  packageRawUrl: (): string => '',
  adminPackageRawUrl: (): string => '',
  importZipBatch: async () => [],
  importSkillDirectory: async () => [],
  createSkill: async (input: { name: string; description?: string; collection?: string; tags: string[]; source: SkillSource; minLevel?: SkillMinLevel }): Promise<Skill> => {
    const key = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `skill-${Date.now()}`;
    const created: SkillView = {
      id: `sk-${Date.now()}`,
      key,
      name: input.name,
      description: input.description ?? '',
      collection: input.collection ?? '通用',
      tags: input.tags,
      source: input.source,
      minLevel: input.minLevel ?? 0,
      ownerRef: 'demo-admin',
      approvalStatus: 'approved',
      defaultVersion: '1.0.0',
      latestVersion: '1.0.0',
      pendingVersion: null,
      downloadCount: 0,
      createdAt: nowIso(0),
      updatedAt: nowIso(0),
      versions: [makeVersion(`v-${Date.now()}`, '1.0.0', '创建 Skill', 'approved', 0)],
    };
    demoSkills = [created, ...demoSkills];
    return created;
  },
  updateSkill: async (key: string, input: { description?: string; collection?: string; tags?: string[]; source?: SkillSource; minLevel?: SkillMinLevel }): Promise<Skill> => {
    demoSkills = demoSkills.map((s) => (s.key === key ? { ...s, ...input, updatedAt: nowIso(0) } : s));
    return findSkill(key);
  },
  deleteSkill: async (key: string): Promise<{ ok: boolean }> => {
    demoSkills = demoSkills.filter((s) => s.key !== key);
    return { ok: true };
  },
  createVersion: async (key: string, input: { changelog?: string }): Promise<VersionView & { approvalStatus: 'pending' | 'approved' }> => {
    const v = makeVersion(`v-${Date.now()}`, '1.0.2', input.changelog ?? '新版本', 'pending', 0);
    demoSkills = demoSkills.map((s) => (s.key === key ? { ...s, pendingVersion: v.version, versions: [v, ...s.versions] } : s));
    return { ...v, approvalStatus: 'pending' };
  },
  listEditablePackageFiles: async (key: string) =>
    getFiles(key).map((f) => ({ path: f.path, size: f.content.length, previewable: true })),
  readEditablePackageFile: async (key: string, _version: string, file: string) => {
    const found = getFiles(key).find((f) => f.path === file);
    if (!found) throw new Error(`File "${file}" not found.`);
    return { path: found.path, content: found.content };
  },
  inspectPackage: async (file: File) => ({
    name: file.name.replace(/\.(zip|skill)$/i, ''),
    description: 'Demo inspected package',
    skillMd: `---\nname: ${file.name}\ndescription: Demo inspected package\n---\n`,
    fileCount: 2,
  }),
  uploadSkillVersionArchive: async (key: string, _file: File, input: { changelog?: string }) =>
    demoApi.createVersion(key, { changelog: input.changelog }),
  uploadSkillVersionDirectory: async (key: string, _files: Array<{ file: File; path: string }>, input: { changelog?: string }) =>
    demoApi.createVersion(key, { changelog: input.changelog }),
  previewVersionDiffArchive: async (key: string) => demoApi.diffVersions(key, '1.0.2', '1.0.1'),
  previewVersionDiffDirectory: async (key: string) => demoApi.diffVersions(key, '1.0.2', '1.0.1'),
  previewVersionDiffJson: async (key: string) => demoApi.diffVersions(key, '1.0.2', '1.0.1'),
  downloadUrl: (key: string, version?: string): string =>
    `data:text/plain;charset=utf-8,${encodeURIComponent(`SkillHub Demo Package: ${key} v${version ?? 'latest'}\n\n` + (getFiles(key)[0]?.content ?? ''))}`,
  approveSkill: async (key: string): Promise<Skill> => findSkill(key),
  approveVersion: async (key: string, version: string, _note?: string, targetVersion?: string): Promise<SkillView> => {
    const finalVer = targetVersion || version;
    demoSkills = demoSkills.map((s) => {
      if (s.key !== key) return s;
      return {
        ...s,
        approvalStatus: 'approved',
        defaultVersion: finalVer,
        pendingVersion: null,
        versions: s.versions.map((v) => (v.version === version ? { ...v, version: finalVer, approvalStatus: 'approved', reviewedBy: '管理员', reviewedAt: nowIso(0) } : v)),
      };
    });
    return findSkill(key);
  },
  rejectVersion: async (key: string, version: string, note: string): Promise<SkillView> => {
    demoSkills = demoSkills.map((s) => {
      if (s.key !== key) return s;
      return {
        ...s,
        pendingVersion: null,
        versions: s.versions.map((v) => (v.version === version ? { ...v, approvalStatus: 'rejected', reviewNote: note, reviewedBy: '管理员', reviewedAt: nowIso(0) } : v)),
      };
    });
    return findSkill(key);
  },
  unpublishSkill: async (key: string): Promise<Skill> => findSkill(key),
  getAdminUsage: async (params: { limit?: number; offset?: number; kind?: UsageEventKind; skillKey?: string } = {}): Promise<UsageStatsResponse> => {
    const q = params.skillKey?.trim().toLowerCase() ?? '';
    const filtered = demoUsageEvents.filter((e) => (!params.kind || e.kind === params.kind) && (!q || (e.skillKey ?? '').toLowerCase().includes(q)));
    const start = params.offset ?? 0;
    const limit = params.limit ?? 20;
    return {
      summary: {
        totalCalls: 237,
        calls24h: 48,
        calls7d: 184,
        errorCalls: 2,
        avgDurationMs: 19,
        p95DurationMs: 41,
        lastCalledAt: demoUsageEvents[0]?.createdAt ?? null,
        byKind: {
          mcp_search: 82,
          mcp_get_skill: 94,
          mcp_read_file: 37,
          download: 24,
        },
        topSkills: [
          { skillKey: 'webapp-testing', calls: 64, lastCalledAt: nowIso(8) },
          { skillKey: 'figma-to-production', calls: 53, lastCalledAt: nowIso(32) },
          { skillKey: 'product-prd-helper', calls: 42, lastCalledAt: nowIso(95) },
        ],
        topAccounts: [
          { accountId: 'u-1', accountName: '张敏', username: 'alice', calls: 92, lastCalledAt: nowIso(8) },
          { accountId: 'demo-admin', accountName: '管理员', username: 'admin', calls: 81, lastCalledAt: nowIso(4) },
          { accountId: 'u-2', accountName: '李浩', username: 'bob', calls: 64, lastCalledAt: nowIso(32) },
        ],
      },
      events: filtered.slice(start, start + limit),
      totalEvents: filtered.length,
    };
  },
};
