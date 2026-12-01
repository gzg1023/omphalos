export type UsageEventKind = 'mcp_search' | 'mcp_get_skill' | 'mcp_read_file' | 'download';
export type UsageEventStatus = 'ok' | 'error';

export interface UsageEventView {
  id: string;
  createdAt: string;
  durationMs: number;
  kind: UsageEventKind;
  toolName: string;
  accountId: string | null;
  accountName: string;
  username: string;
  skillKey: string | null;
  version: string | null;
  status: UsageEventStatus;
  detail: string | null;
}

export interface UsageTopSkillView {
  skillKey: string;
  calls: number;
  lastCalledAt: string;
}

export interface UsageTopAccountView {
  accountId: string | null;
  accountName: string;
  username: string;
  calls: number;
  lastCalledAt: string;
}

export interface UsageSummaryView {
  totalCalls: number;
  calls24h: number;
  calls7d: number;
  avgDurationMs: number;
  lastCalledAt: string | null;
  topSkills: UsageTopSkillView[];
  topAccounts: UsageTopAccountView[];
}

export interface UsageStatsResponse {
  summary: UsageSummaryView;
  events: UsageEventView[];
  totalEvents: number;
}
