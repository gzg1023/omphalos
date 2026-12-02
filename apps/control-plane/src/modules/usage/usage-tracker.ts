import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type {
  UsageEventKind,
  UsageEventStatus,
  UsageEventView,
  UsageStatsResponse,
  UsageTopAccountView,
  UsageTopSkillView,
} from '@omphalos/contracts';
import { usageEventsMigration } from '../../migrations/013_usage_events.js';
import { usageDetailsMigration } from '../../migrations/014_usage_details.js';

export interface RecordUsageInput {
  kind: UsageEventKind;
  toolName: string;
  durationMs: number;
  payloadBytes?: number;
  clientName?: string;
  accountId?: string | null;
  accountName?: string;
  username?: string;
  skillKey?: string | null;
  version?: string | null;
  status: UsageEventStatus;
  detail?: string | null;
}

export interface QueryUsageInput {
  limit?: number;
  offset?: number;
  kind?: UsageEventKind;
  skillKey?: string;
  accountId?: string;
}

interface UsageRow {
  id: string;
  created_at: string;
  duration_ms: number;
  payload_bytes: number;
  client_name: string;
  kind: UsageEventKind;
  tool_name: string;
  account_id: string | null;
  account_name: string;
  username: string;
  skill_key: string | null;
  version: string | null;
  status: UsageEventStatus;
  detail: string | null;
}

export function detectClientName(userAgent?: string): string {
  const ua = (userAgent ?? '').trim();
  if (!ua) return '';
  const lower = ua.toLowerCase();
  if (lower.includes('workbuddy')) return 'WorkBuddy';
  if (lower.includes('codex')) return 'Codex';
  if (lower.includes('claude')) return 'Claude Code';
  if (lower.includes('curl/')) return 'curl';
  if (lower.includes('node')) return 'Node';
  if (lower.includes('mozilla/')) return 'Browser';
  return ua.split(/[\s/]+/)[0]?.slice(0, 32) ?? '';
}

export class UsageTracker {
  private readonly db: DatabaseSync;

  constructor(databasePath: string) {
    this.db = new DatabaseSync(databasePath);
    this.db.exec('PRAGMA journal_mode=WAL;');
    this.db.exec('PRAGMA busy_timeout=5000;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);');
    const exists = this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('013_usage_events');
    if (!exists) {
      this.db.exec(usageEventsMigration);
      this.db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)').run('013_usage_events', new Date().toISOString());
    }
    const detailsExists = this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('014_usage_details');
    if (!detailsExists) {
      this.db.exec(usageDetailsMigration);
      this.db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)').run('014_usage_details', new Date().toISOString());
    }
  }

  record(input: RecordUsageInput): void {
    try {
      this.db.prepare(
        `INSERT INTO usage_events(id, created_at, duration_ms, payload_bytes, client_name, kind, tool_name, account_id, account_name, username, skill_key, version, status, detail)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(),
        new Date().toISOString(),
        Math.max(0, Math.round(input.durationMs)),
        Math.max(0, Math.round(input.payloadBytes ?? 0)),
        input.clientName ?? '',
        input.kind,
        input.toolName,
        input.accountId ?? null,
        input.accountName ?? '',
        input.username ?? '',
        input.skillKey ?? null,
        input.version ?? null,
        input.status,
        input.detail ? input.detail.slice(0, 300) : null,
      );
    } catch {
      // Non-fatal: usage logging must never block Skill delivery.
    }
  }

  queryStats(query: QueryUsageInput = {}): UsageStatsResponse {
    const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);
    const now = Date.now();
    const since24h = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();

    const agg = this.db.prepare(
      `SELECT
         COUNT(*) AS totalCalls,
         SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS calls24h,
         SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS calls7d,
         SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errorCalls,
         COALESCE(ROUND(AVG(duration_ms)), 0) AS avgDurationMs,
         MAX(created_at) AS lastCalledAt
       FROM usage_events`,
    ).get(since24h, since7d) as {
      totalCalls: number;
      calls24h: number | null;
      calls7d: number | null;
      errorCalls: number | null;
      avgDurationMs: number;
      lastCalledAt: string | null;
    };

    const recentDurations = (this.db.prepare(
      'SELECT duration_ms FROM usage_events ORDER BY created_at DESC LIMIT 500',
    ).all() as Array<{ duration_ms: number }>).map((r) => r.duration_ms).sort((a, b) => a - b);
    const p95DurationMs = recentDurations.length
      ? recentDurations[Math.min(recentDurations.length - 1, Math.floor(recentDurations.length * 0.95))]!
      : 0;

    const kindRows = this.db.prepare(
      'SELECT kind, COUNT(*) AS cnt FROM usage_events GROUP BY kind',
    ).all() as Array<{ kind: UsageEventKind; cnt: number }>;
    const byKind: Record<UsageEventKind, number> = {
      mcp_search: 0,
      mcp_get_skill: 0,
      mcp_read_file: 0,
      download: 0,
    };
    for (const row of kindRows) {
      if (row.kind in byKind) byKind[row.kind] = Number(row.cnt);
    }

    const topSkills = (this.db.prepare(
      `SELECT skill_key AS skillKey, COUNT(*) AS calls, MAX(created_at) AS lastCalledAt
       FROM usage_events
       WHERE skill_key IS NOT NULL AND skill_key != ''
       GROUP BY skill_key
       ORDER BY calls DESC, lastCalledAt DESC
       LIMIT 8`,
    ).all() as Array<{ skillKey: string; calls: number; lastCalledAt: string }>);

    const topAccounts = (this.db.prepare(
      `SELECT
         account_id AS accountId,
         MAX(CASE WHEN account_name != '' THEN account_name ELSE '匿名访客' END) AS accountName,
         MAX(username) AS username,
         COUNT(*) AS calls,
         MAX(created_at) AS lastCalledAt
       FROM usage_events
       GROUP BY COALESCE(account_id, '__anonymous__')
       ORDER BY calls DESC, lastCalledAt DESC
       LIMIT 8`,
    ).all() as unknown as UsageTopAccountView[]);

    const conditions: string[] = [];
    const params: Array<string | number> = [];
    if (query.kind) {
      conditions.push('kind = ?');
      params.push(query.kind);
    }
    if (query.skillKey) {
      conditions.push('skill_key LIKE ?');
      params.push(`%${query.skillKey}%`);
    }
    if (query.accountId) {
      conditions.push('account_id = ?');
      params.push(query.accountId);
    }
    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = this.db.prepare(`SELECT COUNT(*) AS total FROM usage_events ${whereClause}`).get(...params) as { total: number };
    const rows = this.db.prepare(
      `SELECT id, created_at, duration_ms, payload_bytes, client_name, kind, tool_name, account_id, account_name, username, skill_key, version, status, detail
       FROM usage_events
       ${whereClause}
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
    ).all(...params, limit, offset) as unknown as UsageRow[];

    const events: UsageEventView[] = rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      durationMs: row.duration_ms,
      payloadBytes: row.payload_bytes,
      clientName: row.client_name,
      kind: row.kind,
      toolName: row.tool_name,
      accountId: row.account_id,
      accountName: row.account_name,
      username: row.username,
      skillKey: row.skill_key,
      version: row.version,
      status: row.status,
      detail: row.detail,
    }));

    return {
      summary: {
        totalCalls: Number(agg.totalCalls ?? 0),
        calls24h: Number(agg.calls24h ?? 0),
        calls7d: Number(agg.calls7d ?? 0),
        errorCalls: Number(agg.errorCalls ?? 0),
        avgDurationMs: Number(agg.avgDurationMs ?? 0),
        p95DurationMs,
        lastCalledAt: agg.lastCalledAt ?? null,
        byKind,
        topSkills: topSkills as UsageTopSkillView[],
        topAccounts,
      },
      events,
      totalEvents: Number(countRow.total ?? 0),
    };
  }

  close(): void {
    this.db.close();
  }
}
