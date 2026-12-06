import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';

const serverEntry = fileURLToPath(new URL('./server.js', import.meta.url));
const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') { srv.close(); reject(new Error('无法分配端口')); return; }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server 提前退出: ${child.exitCode}`);
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch { /* retrying */ }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('等待 server 启动超时');
}

function makeZip(name: string, body: string, extraFiles: Record<string, Uint8Array> = {}): Uint8Array {
  return zipSync({
    'SKILL.md': strToU8(`---\nname: ${name}\ndescription: ${name} desc\n---\n# ${name}\n${body}\n`),
    'assets/secret.png': new Uint8Array(png1x1),
    ...extraFiles,
  });
}

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = raw.match(/omphalos_session=[^;]+/);
  assert.ok(match, `缺少 session cookie: ${raw}`);
  return match[0]!;
}

async function req(baseUrl: string, pathname: string, opts: { method?: string; cookie?: string; json?: unknown; form?: FormData; headers?: Record<string, string> } = {}): Promise<Response> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.cookie) headers.cookie = opts.cookie;
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    body = opts.form;
  }
  return fetch(`${baseUrl}${pathname}`, { method: opts.method ?? 'GET', headers, body });
}

async function mcpRaw(baseUrl: string, body: unknown, opts: { token?: string; cookie?: string } = {}): Promise<Response> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.cookie) headers.cookie = opts.cookie;
  return fetch(`${baseUrl}/mcp`, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function mcpCall(baseUrl: string, toolName: string, args: Record<string, unknown>, token: string): Promise<{ isError?: boolean; text: string }> {
  const res = await mcpRaw(baseUrl, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: toolName, arguments: args },
  }, { token });
  assert.equal(res.status, 200, `MCP HTTP status unexpected: ${res.status}`);
  const raw = await res.text();
  let payload: { result?: { isError?: boolean; content?: Array<{ text?: string }> }; error?: { message?: string } };
  if (raw.trim().startsWith('{')) {
    payload = JSON.parse(raw);
  } else {
    const dataLine = raw.split('\n').find((line) => line.startsWith('data: '));
    assert.ok(dataLine, `无法解析 MCP SSE 响应: ${raw}`);
    payload = JSON.parse(dataLine.slice(6));
  }
  if (payload.error) return { isError: true, text: payload.error.message ?? '' };
  return {
    isError: payload.result?.isError,
    text: payload.result?.content?.[0]?.text ?? '',
  };
}

test('阶梯分级权限与访问边界全链路安全测试（无越权、无信息泄露、调级实时生效）', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'omphalos-sec-'));
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [serverEntry], {
    env: { ...process.env, OMPHALOS_DATA_DIR: dataDir, PORT: String(port) },
    stdio: 'pipe',
  });

  try {
    await waitForHealth(baseUrl, child);

    // 1. 初始化管理员 & 防止二次 setup 劫持
    const setupRes = await req(baseUrl, '/api/auth/setup', { method: 'POST', json: { name: '管理员', password: 'AdminPass123456!' } });
    assert.equal(setupRes.status, 200);
    const adminCookie = extractCookie(setupRes);
    const repeatSetup = await req(baseUrl, '/api/auth/setup', { method: 'POST', json: { name: '攻击者', password: 'EvilPass123456!' } });
    assert.equal(repeatSetup.status, 409);

    // 2. 创建 L1 / L2 / L3 三个等级成员（默认 L1 不可提交，L2/L3 可提交）
    const createMember = async (username: string, name: string, password: string, accessLevel: 1 | 2 | 3) => {
      const r = await req(baseUrl, '/api/admin/accounts', { method: 'POST', cookie: adminCookie, json: { username, name, password, accessLevel } });
      assert.equal(r.status, 201);
      return (await r.json()) as { id: string; username: string; accessLevel: number; canSubmit: boolean };
    };
    const userL1 = await createMember('bob', '一级成员', 'BobPass123456!', 1);
    const userL2 = await createMember('alice', '二级成员', 'AlicePass123456!', 2);
    const userL3 = await createMember('charlie', '三级成员', 'CharliePass123456!', 3);
    assert.equal(userL1.canSubmit, false);
    assert.equal(userL2.canSubmit, true);
    assert.equal(userL3.canSubmit, true);

    const loginAs = async (username: string, password: string) => {
      const r = await req(baseUrl, '/api/auth/login', { method: 'POST', json: { username, password } });
      assert.equal(r.status, 200);
      return extractCookie(r);
    };
    const l1Cookie = await loginAs('bob', 'BobPass123456!');
    const l2Cookie = await loginAs('alice', 'AlicePass123456!');
    const l3Cookie = await loginAs('charlie', 'CharliePass123456!');
    const forgedCookie = 'omphalos_session=forged-invalid-token-123456';

    // 3. 创建 0(公开)、1(L1+)、2(L2+)、3(L3专属) 四个已审批 Skill + 一个未审批公开 Skill
    const createAndUpload = async (key: string, name: string, minLevel: 0 | 1 | 2 | 3, approve: boolean, body = 'Public body') => {
      const cRes = await req(baseUrl, '/api/admin/skills', {
        method: 'POST',
        cookie: adminCookie,
        json: { key, name, description: `${name} 说明`, minLevel },
      });
      assert.equal(cRes.status, 200);
      const vRes = await req(baseUrl, `/api/admin/skills/${key}/versions`, {
        method: 'POST',
        cookie: adminCookie,
        json: {
          version: '1.0.0',
          changelog: '首版',
          files: [
            { path: 'SKILL.md', contentBase64: Buffer.from(`---\nname: ${name}\ndescription: ${name} 说明\n---\n# ${name}\n${body}\n`).toString('base64') },
            { path: 'assets/secret.png', contentBase64: png1x1.toString('base64') },
          ],
        },
      });
      assert.equal(vRes.status, 200);
      if (approve) {
        const aRes = await req(baseUrl, `/api/admin/skills/${key}/versions/1.0.0/approve`, { method: 'POST', cookie: adminCookie, json: {} });
        assert.equal(aRes.status, 200);
      }
    };

    await createAndUpload('public-skill', '公开技能', 0, true, 'v1 approved');
    await createAndUpload('skill-l1', 'L1 技能', 1, true, 'l1 body');
    await createAndUpload('skill-l2', 'L2 技能', 2, true, 'l2 body');
    await createAndUpload('skill-l3', 'L3 技能', 3, true, 'l3 body');
    await createAndUpload('pending-only', '未审批技能', 0, false, 'draft only');

    // 为 public-skill 添加 v3.0.0（先创建并驳回）与 v2.0.0（待审批）；有待审批版本时拒绝重复发版
    for (const [ver, secretText] of [['3.0.0', 'REJECTED_SECRET_V3'], ['2.0.0', 'PENDING_SECRET_V2']] as const) {
      const r = await req(baseUrl, '/api/admin/skills/public-skill/versions', {
        method: 'POST',
        cookie: adminCookie,
        json: {
          version: ver,
          changelog: `版本 ${ver}`,
          files: [
            { path: 'SKILL.md', contentBase64: Buffer.from(`---\nname: 公开技能\ndescription: 公开技能 说明\n---\n# ${secretText}\n`).toString('base64') },
            { path: 'assets/secret.png', contentBase64: png1x1.toString('base64') },
          ],
        },
      });
      assert.equal(r.status, 200);
      if (ver === '3.0.0') {
        assert.equal((await req(baseUrl, '/api/admin/skills/public-skill/versions/3.0.0/reject', { method: 'POST', cookie: adminCookie, json: { note: '包含敏感内容' } })).status, 200);
      }
    }
    assert.equal((await req(baseUrl, '/api/admin/skills/public-skill/versions', {
      method: 'POST',
      cookie: adminCookie,
      json: {
        version: '2.1.0',
        files: [{ path: 'SKILL.md', contentBase64: Buffer.from('---\nname: 公开技能\ndescription: x\n---\n# dup\n').toString('base64') }],
      },
    })).status, 409);

    // 4. 匿名 / 伪造 Cookie / L1 / L2 / L3 越权访问所有管理接口拦截
    const adminEndpoints: Array<[string, string, unknown?]> = [
      ['GET', '/api/admin/levels'],
      ['PUT', '/api/admin/levels', { rules: [{ level: 1, name: '黑客', canSubmit: true }] }],
      ['GET', '/api/admin/accounts'],
      ['POST', '/api/admin/accounts', { username: 'hacker', name: '黑客', password: 'HackerPass123456!', accessLevel: 3 }],
      ['PUT', `/api/admin/accounts/${userL1.id}/level`, { accessLevel: 3 }],
      ['POST', `/api/admin/accounts/${userL2.id}/reset-password`, { password: 'NewPass123456!' }],
      ['POST', `/api/admin/accounts/${userL2.id}/reset-token`],
      ['DELETE', `/api/admin/accounts/${userL2.id}`],
      ['GET', '/api/admin/skills'],
      ['GET', '/api/admin/skills/skill-l3'],
      ['GET', '/api/admin/skills/skill-l3/versions/1.0.0/files'],
      ['GET', '/api/admin/skills/skill-l3/versions/1.0.0/file?path=SKILL.md'],
      ['GET', '/api/admin/skills/skill-l3/versions/1.0.0/raw?path=assets/secret.png'],
      ['GET', '/api/admin/reviews/pending'],
      ['GET', '/api/admin/settings/storage'],
      ['PUT', '/api/admin/settings/version-approval', { minorVersionApprovalRequired: false }],
      ['POST', '/api/admin/tags', { name: '非法标签' }],
      ['PUT', '/api/admin/tags/test', { name: '非法改名' }],
      ['POST', '/api/admin/collections', { name: '非法合集' }],
      ['PUT', '/api/admin/collections/test', { name: '非法改名' }],
      ['POST', '/api/admin/skills', { name: '越权技能' }],
      ['PUT', '/api/admin/skills/skill-l3', { minLevel: 0 }],
      ['DELETE', '/api/admin/skills/skill-l3'],
      ['POST', '/api/admin/skills/public-skill/approve'],
      ['POST', '/api/admin/skills/public-skill/unpublish'],
      ['POST', '/api/admin/skills/public-skill/versions/2.0.0/approve', {}],
      ['POST', '/api/admin/skills/public-skill/versions/2.0.0/reject', { note: '越权驳回' }],
    ];
    for (const [method, endpoint, body] of adminEndpoints) {
      assert.equal((await req(baseUrl, endpoint, { method, json: body })).status, 401, `匿名 ${method} ${endpoint}`);
      assert.equal((await req(baseUrl, endpoint, { method, cookie: forgedCookie, json: body })).status, 401, `伪造 ${method} ${endpoint}`);
      assert.equal((await req(baseUrl, endpoint, { method, cookie: l1Cookie, json: body })).status, 403, `L1 ${method} ${endpoint}`);
      assert.equal((await req(baseUrl, endpoint, { method, cookie: l3Cookie, json: body })).status, 403, `L3 ${method} ${endpoint}`);
    }

    // 5. 阶梯可见性严格隔离（L3 >= L2 >= L1 > 匿名）
    const listKeys = async (cookie?: string) => {
      const r = await req(baseUrl, '/api/skills', { cookie });
      assert.equal(r.status, 200);
      return ((await r.json()) as Array<{ key: string }>).map((s) => s.key).sort();
    };
    assert.deepEqual(await listKeys(), ['public-skill']);
    assert.deepEqual(await listKeys(l1Cookie), ['public-skill', 'skill-l1']);
    assert.deepEqual(await listKeys(l2Cookie), ['public-skill', 'skill-l1', 'skill-l2']);
    assert.deepEqual(await listKeys(l3Cookie), ['public-skill', 'skill-l1', 'skill-l2', 'skill-l3']);

    const skillEndpoints = (key: string) => [
      `/api/skills/${key}`,
      `/api/skills/${key}/diff?to=1.0.0`,
      `/api/skills/${key}/versions/1.0.0/files`,
      `/api/skills/${key}/versions/1.0.0/file?path=SKILL.md`,
      `/api/skills/${key}/versions/1.0.0/raw?path=assets/secret.png`,
      `/api/download/${key}`,
    ];
    for (const ep of skillEndpoints('skill-l1')) {
      assert.equal((await req(baseUrl, ep)).status, 403, `匿名访问 ${ep}`);
      assert.equal((await req(baseUrl, ep, { cookie: l1Cookie })).status, 200, `L1 访问 ${ep}`);
    }
    for (const ep of skillEndpoints('skill-l2')) {
      assert.equal((await req(baseUrl, ep)).status, 403, `匿名访问 ${ep}`);
      assert.equal((await req(baseUrl, ep, { cookie: l1Cookie })).status, 403, `L1 访问 ${ep}`);
      assert.equal((await req(baseUrl, ep, { cookie: l2Cookie })).status, 200, `L2 访问 ${ep}`);
    }
    for (const ep of skillEndpoints('skill-l3')) {
      assert.equal((await req(baseUrl, ep)).status, 403, `匿名访问 ${ep}`);
      assert.equal((await req(baseUrl, ep, { cookie: l1Cookie })).status, 403, `L1 访问 ${ep}`);
      assert.equal((await req(baseUrl, ep, { cookie: l2Cookie })).status, 403, `L2 访问 ${ep}`);
      assert.equal((await req(baseUrl, ep, { cookie: l3Cookie })).status, 200, `L3 访问 ${ep}`);
    }

    // 6. 未审批/已驳回版本内容与反向 Diff 防泄露检查
    const unapprovedLeaks = [
      '/api/skills/public-skill/versions/2.0.0/files',
      '/api/skills/public-skill/versions/2.0.0/file?path=SKILL.md',
      '/api/skills/public-skill/versions/2.0.0/raw?path=assets/secret.png',
      '/api/skills/public-skill/versions/3.0.0/files',
      '/api/skills/public-skill/versions/3.0.0/file?path=SKILL.md',
      '/api/skills/public-skill/versions/3.0.0/raw?path=assets/secret.png',
      '/api/skills/public-skill/diff?to=2.0.0',
      '/api/skills/public-skill/diff?to=3.0.0',
      '/api/skills/public-skill/diff?to=1.0.0&from=2.0.0',
      '/api/skills/public-skill/diff?to=1.0.0&from=3.0.0',
    ];
    for (const ep of unapprovedLeaks) {
      assert.equal((await req(baseUrl, ep)).status, 403, `匿名 ${ep}`);
      assert.equal((await req(baseUrl, ep, { cookie: l3Cookie })).status, 403, `L3 ${ep}`);
      assert.equal((await req(baseUrl, ep, { cookie: adminCookie })).status, 200, `管理员 ${ep}`);
    }
    assert.equal((await req(baseUrl, '/api/download/public-skill?version=2.0.0', { cookie: l3Cookie })).status, 404);
    assert.equal((await req(baseUrl, '/api/download/public-skill?version=3.0.0', { cookie: l3Cookie })).status, 404);

    // 7. 分级提交权限控制：L1 禁止提交，L2 可提交；降级或修改等级规则对活跃会话立即生效
    const submitForm = (fileName: string) => {
      const form = new FormData();
      form.append('file', new File([Buffer.from(makeZip(fileName, 'body'))], `${fileName}.zip`, { type: 'application/zip' }));
      return form;
    };
    assert.equal((await req(baseUrl, '/api/skills/submit', { method: 'POST', form: submitForm('anon-tool') })).status, 401);
    assert.equal((await req(baseUrl, '/api/skills/submit', { method: 'POST', cookie: l1Cookie, form: submitForm('l1-tool') })).status, 403);
    assert.equal((await req(baseUrl, '/api/skills/submit-directory', { method: 'POST', cookie: l1Cookie, form: new FormData() })).status, 403);

    // L2(alice) 正常提交；在审批前仅本人可在 /api/my/skills 看到，公开目录和其他成员看不到
    assert.equal((await req(baseUrl, '/api/my/skills')).status, 401);
    assert.equal((await req(baseUrl, '/api/skills/submit', { method: 'POST', cookie: l2Cookie, form: submitForm('alice-tool') })).status, 201);
    const alicePending = (await (await req(baseUrl, '/api/my/skills', { cookie: l2Cookie })).json()) as Array<{ key: string; approvalStatus: string }>;
    assert.deepEqual(alicePending.map((s) => s.key), ['alice-tool']);
    assert.equal(alicePending[0]?.approvalStatus, 'pending');
    const l3Mine = (await (await req(baseUrl, '/api/my/skills', { cookie: l3Cookie })).json()) as Array<{ key: string }>;
    assert.deepEqual(l3Mine, []);
    assert.equal((await listKeys(l3Cookie)).includes('alice-tool'), false);
    assert.equal((await req(baseUrl, '/api/admin/skills/alice-tool/versions/1.0.0/approve', { method: 'POST', cookie: adminCookie, json: {} })).status, 200);
    const aliceApproved = (await (await req(baseUrl, '/api/my/skills', { cookie: l2Cookie })).json()) as Array<{ key: string; approvalStatus: string; versions: Array<{ approvalStatus: string; reviewedBy: string | null }> }>;
    assert.equal(aliceApproved[0]?.approvalStatus, 'approved');
    assert.equal(aliceApproved[0]?.versions[0]?.reviewedBy, '管理员');
    // L3(charlie) 也不能修改 alice 的 Skill
    assert.equal((await req(baseUrl, '/api/skills/alice-tool/versions/1.0.0/editor-files', { cookie: l3Cookie })).status, 403);
    assert.equal((await req(baseUrl, '/api/skills/alice-tool/versions', { method: 'POST', cookie: l3Cookie, json: { version: '1.0.1', files: [] } })).status, 403);

    // 管理员将 alice 从 L2 降级为 L1：无需重登，立即失去 L2 Skill 可见性与提交/发版权限
    assert.equal((await req(baseUrl, `/api/admin/accounts/${userL2.id}/level`, { method: 'PUT', cookie: adminCookie, json: { accessLevel: 1 } })).status, 200);
    assert.equal((await req(baseUrl, '/api/skills/skill-l2', { cookie: l2Cookie })).status, 403);
    assert.equal((await req(baseUrl, '/api/download/skill-l2', { cookie: l2Cookie })).status, 403);
    assert.equal((await req(baseUrl, '/api/skills/submit', { method: 'POST', cookie: l2Cookie, form: submitForm('alice-tool-2') })).status, 403);
    assert.equal((await req(baseUrl, '/api/skills/alice-tool/versions/1.0.0/editor-files', { cookie: l2Cookie })).status, 403);
    assert.equal((await req(baseUrl, '/api/skills/alice-tool/versions', {
      method: 'POST',
      cookie: l2Cookie,
      json: { version: '1.0.1', baseVersion: '1.0.0', files: [{ path: 'SKILL.md', contentBase64: Buffer.from('---\nname: alice-tool\ndescription: x\n---\n# bypass\n').toString('base64') }] },
    })).status, 403);

    // 管理员动态修改等级规则（关闭 L3 的提交权限）：L3 活跃会话立即禁止提交
    assert.equal((await req(baseUrl, '/api/admin/levels', {
      method: 'PUT',
      cookie: adminCookie,
      json: { rules: [{ level: 3, name: '核心', canSubmit: false }] },
    })).status, 200);
    assert.equal((await req(baseUrl, '/api/skills/submit', { method: 'POST', cookie: l3Cookie, form: submitForm('l3-blocked') })).status, 403);

    // 8. Identity Token 中间层与 MCP 强制 Bearer Token 鉴权、分级隔离、精简工具、下载计数
    assert.equal((await req(baseUrl, '/api/auth/token')).status, 401);
    const adminTokenRes = await req(baseUrl, '/api/auth/token', { cookie: adminCookie });
    assert.equal(adminTokenRes.status, 200);
    const adminToken = ((await adminTokenRes.json()) as { token: string }).token;
    assert.ok(adminToken.startsWith('skh_'));
    const l1Token = ((await (await req(baseUrl, '/api/auth/token', { cookie: l1Cookie })).json()) as { token: string }).token;
    const l3Token = ((await (await req(baseUrl, '/api/auth/token', { cookie: l3Cookie })).json()) as { token: string }).token;

    // 管理员的只读个人 Token 不能调用 /api/admin/* 管理写接口
    assert.equal((await req(baseUrl, '/api/admin/accounts', { headers: { authorization: `Bearer ${adminToken}` } })).status, 401);

    // 匿名 / 仅 Cookie / 伪造 Token 访问 /mcp 必须被 401 拦截
    const initBody = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } } };
    assert.equal((await mcpRaw(baseUrl, initBody)).status, 401);
    assert.equal((await mcpRaw(baseUrl, initBody, { cookie: l3Cookie })).status, 401);
    assert.equal((await mcpRaw(baseUrl, initBody, { token: 'skh_invalid_token_1234567890123456' })).status, 401);

    // tools/list 精简为 3 个工具（get_skill, read_skill_file, search_skills）
    const toolsListRes = await mcpRaw(baseUrl, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, { token: l1Token });
    assert.equal(toolsListRes.status, 200);
    const toolsRaw = await toolsListRes.text();
    const toolsJson = JSON.parse(toolsRaw.trim().startsWith('{') ? toolsRaw : (toolsRaw.split('\n').find((l) => l.startsWith('data: '))?.slice(6) ?? '{}')) as { result?: { tools?: Array<{ name: string }> } };
    assert.deepEqual((toolsJson.result?.tools ?? []).map((t) => t.name).sort(), ['get_skill', 'read_skill_file', 'search_skills']);

    // 分级隔离 + 未审批拦截 + 分页与合集统计
    const mcpL1Search = await mcpCall(baseUrl, 'search_skills', {}, l1Token);
    const mcpL1Payload = JSON.parse(mcpL1Search.text) as { total: number; offset: number; limit: number; hasMore: boolean; collections: Record<string, number>; items: Array<{ key: string }> };
    assert.deepEqual(mcpL1Payload.items.map((s) => s.key).sort(), ['alice-tool', 'public-skill', 'skill-l1']);
    assert.equal(mcpL1Payload.total, 3);
    assert.equal(mcpL1Payload.hasMore, false);
    assert.equal(mcpL1Payload.collections['通用'], 3);
    const mcpL1Page2 = await mcpCall(baseUrl, 'search_skills', { limit: 2, offset: 2 }, l1Token);
    const mcpL1Page2Payload = JSON.parse(mcpL1Page2.text) as { total: number; offset: number; hasMore: boolean; items: Array<{ key: string }> };
    assert.equal(mcpL1Page2Payload.total, 3);
    assert.equal(mcpL1Page2Payload.offset, 2);
    assert.equal(mcpL1Page2Payload.hasMore, false);
    assert.equal(mcpL1Page2Payload.items.length, 1);
    assert.equal((await mcpCall(baseUrl, 'get_skill', { key: 'skill-l2' }, l1Token)).isError, true);

    // get_skill 返回 files[] + packageUrl，并累加 downloadCount；read_skill_file 不重复累加
    const beforeSkill = (await (await req(baseUrl, '/api/skills/skill-l3', { cookie: l3Cookie })).json()) as { downloadCount: number };
    const l3Get = await mcpCall(baseUrl, 'get_skill', { key: 'skill-l3' }, l3Token);
    assert.equal(l3Get.isError, undefined);
    const l3GetPayload = JSON.parse(l3Get.text) as { skillMd: string; files: Array<{ path: string }>; packageUrl: string };
    assert.ok(l3GetPayload.skillMd.includes('l3 body'));
    assert.ok(l3GetPayload.files.some((f) => f.path === 'SKILL.md'));
    assert.ok(l3GetPayload.packageUrl.includes('/api/download/skill-l3'));
    const afterGetSkill = (await (await req(baseUrl, '/api/skills/skill-l3', { cookie: l3Cookie })).json()) as { downloadCount: number };
    assert.equal(afterGetSkill.downloadCount, beforeSkill.downloadCount + 1);

    const readFileRes = await mcpCall(baseUrl, 'read_skill_file', { key: 'skill-l3', file_path: 'SKILL.md' }, l3Token);
    assert.equal(readFileRes.isError, undefined);
    assert.ok(readFileRes.text.includes('l3 body'));
    const afterReadFile = (await (await req(baseUrl, '/api/skills/skill-l3', { cookie: l3Cookie })).json()) as { downloadCount: number };
    assert.equal(afterReadFile.downloadCount, beforeSkill.downloadCount + 1);

    // Bearer Token 也能直接下载 packageUrl 对应的 L3 ZIP（且 L1 Token 被 403 拒绝）
    assert.equal((await req(baseUrl, '/api/download/skill-l3', { headers: { authorization: `Bearer ${l1Token}` } })).status, 403);
    assert.equal((await req(baseUrl, '/api/download/skill-l3', { headers: { authorization: `Bearer ${l3Token}` } })).status, 200);

    // 未审批 Skill / 未审批版本通过 MCP 访问被拦截
    assert.equal((await mcpCall(baseUrl, 'get_skill', { key: 'pending-only' }, l3Token)).isError, true);
    assert.equal((await mcpCall(baseUrl, 'read_skill_file', { key: 'public-skill', version: '2.0.0', file_path: 'SKILL.md' }, l3Token)).isError, true);

    // 8. 调用统计：非管理员被 403 拒绝，管理员可查到 MCP 与下载明细（含耗时与时间）
    assert.equal((await req(baseUrl, '/api/admin/usage', { cookie: l1Cookie })).status, 403);
    const usageRes = await req(baseUrl, '/api/admin/usage?limit=50', { cookie: adminCookie });
    assert.equal(usageRes.status, 200);
    const usagePayload = (await usageRes.json()) as {
      summary: { totalCalls: number; calls24h: number; lastCalledAt: string | null };
      events: Array<{ kind: string; status: string; durationMs: number; createdAt: string }>;
      totalEvents: number;
    };
    assert.ok(usagePayload.summary.totalCalls >= 6);
    assert.ok(usagePayload.summary.calls24h >= 6);
    assert.ok(Boolean(usagePayload.summary.lastCalledAt));
    assert.ok(usagePayload.events.some((e) => e.kind === 'mcp_search' && e.status === 'ok'));
    assert.ok(usagePayload.events.some((e) => e.kind === 'mcp_get_skill' && e.status === 'ok'));
    assert.ok(usagePayload.events.some((e) => e.kind === 'mcp_read_file' && e.status === 'ok'));
    assert.ok(usagePayload.events.some((e) => e.kind === 'download' && e.status === 'ok'));
    assert.ok(usagePayload.events.every((e) => typeof e.durationMs === 'number' && e.durationMs >= 0 && Boolean(e.createdAt)));

    // 存储统计接口返回数量与体积
    const storageRes = await req(baseUrl, '/api/admin/settings/storage', { cookie: adminCookie });
    assert.equal(storageRes.status, 200);
    const storagePayload = (await storageRes.json()) as { skillCount: number; versionCount: number; fileCount: number; markdownCount: number; totalBytes: number };
    assert.ok(storagePayload.skillCount >= 1);
    assert.ok(storagePayload.versionCount >= 1);
    assert.ok(storagePayload.fileCount >= 1);
    assert.ok(storagePayload.markdownCount >= 1);
    assert.ok(storagePayload.totalBytes > 0);

    // Token 轮换立即吊销旧 Token
    const rotatedL1 = (await (await req(baseUrl, '/api/auth/token/rotate', { method: 'POST', cookie: l1Cookie })).json()) as { token: string };
    assert.notEqual(rotatedL1.token, l1Token);
    assert.equal((await mcpRaw(baseUrl, initBody, { token: l1Token })).status, 401);
    assert.equal((await mcpRaw(baseUrl, initBody, { token: rotatedL1.token })).status, 200);

    // 9. 重置密码立即吊销 Web 会话 & 删除成员同时立即吊销 Token 与禁止登录
    assert.equal((await req(baseUrl, `/api/admin/accounts/${userL3.id}/reset-password`, { method: 'POST', cookie: adminCookie, json: { password: 'CharlieNewPass123!' } })).status, 200);
    assert.equal((await req(baseUrl, '/api/skills/skill-l3', { cookie: l3Cookie })).status, 403);
    assert.equal((await req(baseUrl, `/api/admin/accounts/${userL3.id}`, { method: 'DELETE', cookie: adminCookie })).status, 200);
    assert.equal((await mcpRaw(baseUrl, initBody, { token: l3Token })).status, 401);
    assert.equal((await req(baseUrl, '/api/auth/login', { method: 'POST', json: { username: 'charlie', password: 'CharlieNewPass123!' } })).status, 401);
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
    await rm(dataDir, { recursive: true, force: true });
  }
});
