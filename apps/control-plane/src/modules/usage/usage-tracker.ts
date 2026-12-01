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

export interface RecordUsageInput {
  kind: UsageEventKind;
  toolName: string;
  durationMs: number;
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
  }

  record(input: RecordUsageInput): void {
    try {
      this.db.prepare(
        `INSERT INTO usage_events(id, created_at, duration_ms, kind, tool_name, account_id, account_name, username, skill_key, version, status, detail)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        randomUUID(),
        new Date().toISOString(),
        Math.max(0, Math.round(input.durationMs)),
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
         COALESCE(ROUND(AVG(duration_ms)), 0) AS avgDurationMs,
         MAX(created_at) AS lastCalledAt
       FROM usage_events`,
    ).get(since24h, since7d) as {
      totalCalls: number;
      calls24h: number | null;
      calls7d: number | null;
      avgDurationMs: number;
      lastCalledAt: string | null;
    };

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
      `SELECT id, created_at, duration_ms, kind, tool_name, account_id, account_name, username, skill_key, version, status, detail
       FROM usage_events
       ${whereClause}
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
    ).all(...params, limit, offset) as unknown as UsageRow[];

    const events: UsageEventView[] = rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      durationMs: row.duration_ms,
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
        avgDurationMs: Number(agg.avgDurationMs ?? 0),
        lastCalledAt: agg.lastCalledAt ?? null,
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
