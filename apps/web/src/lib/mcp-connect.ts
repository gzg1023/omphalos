import { locale, t } from './i18n';

export type AgentConnectMode = 'prompt' | 'claude' | 'codex' | 'workbuddy';

export const FULL_MASK_TOKEN = '••••••••••••••••••••••••••••••••';

export function maskToken(_token: string): string {
  return FULL_MASK_TOKEN;
}

export function buildMcpPrompt(endpoint: string, token: string): string {
  if (locale.value === 'en') {
    return `Please connect my enterprise SkillHub MCP server (global user config) so you can read and follow Skills whenever I share a Skill name or key:

- Server name: skillhub
- Transport: Streamable HTTP
- URL: ${endpoint}
- Header: Authorization: Bearer ${token}

Please follow these steps:
1. Save the MCP configuration to your global user config (keep the token confidential — do not echo it in replies or commit it to git).
2. Immediately call skillhub's search_skills tool to verify connectivity, and reply only with whether it succeeded and how many Skills are available.
3. When I mention a Skill name or key later, call get_skill to read SKILL.md; if referenced, call read_skill_file for package files or download packageUrl using the same Bearer token.`;
  }
  return `帮我接入公司的 SkillHub MCP 服务，后续我把 Skill 名称或 key 发给你时，直接从这里读取并按规范执行：

- 服务名称：skillhub
- 传输协议：Streamable HTTP
- 服务地址：${endpoint}
- 请求头：Authorization: Bearer ${token}

请按顺序完成：
1. 将上述 MCP 配置保存到你的全局用户配置中（请勿在回复中回显 Token 或将其提交到代码仓库）。
2. 立即调用 skillhub 的 search_skills 工具验证连通性，只回复我是否连接成功以及当前可用的 Skill 数量。
3. 以后使用 Skill 时，直接调用 get_skill 读取主说明；若需读取包内参考文档或脚本，再按需调用 read_skill_file 或使用同一 Token 下载 packageUrl。`;
}

export function buildClaudeCodeCommand(endpoint: string, token: string): string {
  return `claude mcp add --transport http --scope user skillhub ${endpoint} --header "Authorization: Bearer ${token}"`;
}

export function buildCodexConfig(endpoint: string, token: string): string {
  return `[mcp_servers.skillhub]
url = "${endpoint}"
http_headers = { Authorization = "Bearer ${token}" }`;
}

export function buildWorkBuddyConfig(endpoint: string, token: string): string {
  return JSON.stringify({
    mcpServers: {
      skillhub: {
        type: 'http',
        url: endpoint,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    },
  }, null, 2);
}

export function buildConnectSnippet(mode: AgentConnectMode, endpoint: string, token: string): string {
  if (mode === 'claude') return buildClaudeCodeCommand(endpoint, token);
  if (mode === 'codex') return buildCodexConfig(endpoint, token);
  if (mode === 'workbuddy') return buildWorkBuddyConfig(endpoint, token);
  return buildMcpPrompt(endpoint, token);
}

export function connectModeHint(mode: AgentConnectMode): string {
  if (mode === 'claude') return t('mcp.hintClaude');
  if (mode === 'codex') return t('mcp.hintCodex');
  if (mode === 'workbuddy') return t('mcp.hintWorkBuddy');
  return t('mcp.hintPrompt');
}
