import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { AccessLevel, AccessLevelRule } from '@omphalos/contracts';
import { accountsMigration } from '../../migrations/003_accounts.js';
import { accountRemovalMigration } from '../../migrations/004_account_removal.js';
import { authMigration } from '../../migrations/002_auth.js';
import { accountPermissionsMigration } from '../../migrations/010_skill_visibility.js';
import { accountAccessLevelsMigration } from '../../migrations/011_access_levels.js';

type Row = Record<string, unknown>;
const stamp = (): string => new Date().toISOString();
const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
const passwordHash = (password: string, salt: string): string => scryptSync(password, salt, 64).toString('hex');

const DEFAULT_LEVEL_RULES: AccessLevelRule[] = [
  { level: 1, name: '基础', canSubmit: false },
  { level: 2, name: '进阶', canSubmit: true },
  { level: 3, name: '核心', canSubmit: true },
];

export type AccountRole = 'admin' | 'member';
export interface AdminProfile {
  id: string;
  username: string;
  name: string;
  role: AccountRole;
  accessLevel: AccessLevel;
  accessLevelName: string;
  canSubmit: boolean;
}
export interface AccountSummary {
  id: string;
  username: string;
  name: string;
  role: AccountRole;
  accessLevel: AccessLevel;
  accessLevelName: string;
  canSubmit: boolean;
  createdAt: string;
}

function normalizeLevel(value: unknown): AccessLevel {
  if (value === 1 || value === 2 || value === 3) return value;
  throw new Error('用户等级只能是 1（L1）、2（L2）或 3（L3）。');
}

export class AuthService {
  private readonly db: DatabaseSync;
  constructor(databasePath: string) {
    this.db = new DatabaseSync(databasePath);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);');
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('002_auth')) {
      this.db.exec(authMigration);
      this.db.prepare("INSERT OR IGNORE INTO admin_account(id,username,display_name,password_hash,password_salt,updated_at) VALUES(1,'admin','管理员','','',?)").run(stamp());
      this.db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)').run('002_auth', stamp());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('003_accounts')) {
      this.db.exec(accountsMigration);
      this.db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)').run('003_accounts', stamp());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('004_account_removal')) {
      this.db.exec(accountRemovalMigration);
      this.db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)').run('004_account_removal', stamp());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('010_account_permissions')) {
      this.db.exec(accountPermissionsMigration);
      this.db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)').run('010_account_permissions', stamp());
    }
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('011_account_access_levels')) {
      this.db.exec(accountAccessLevelsMigration);
      this.db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)').run('011_account_access_levels', stamp());
    }
    this.ensureDefaultLevelRules();
  }

  private ensureDefaultLevelRules(): void {
    const insert = this.db.prepare('INSERT OR IGNORE INTO access_level_rules(level, name, can_submit, updated_at) VALUES (?, ?, ?, ?)');
    const now = stamp();
    for (const rule of DEFAULT_LEVEL_RULES) {
      insert.run(rule.level, rule.name, rule.canSubmit ? 1 : 0, now);
    }
  }

  private ruleMap(): Map<AccessLevel, AccessLevelRule> {
    const map = new Map<AccessLevel, AccessLevelRule>();
    for (const rule of this.levelRules()) map.set(rule.level, rule);
    return map;
  }

  close(): void { this.db.close(); }
  setupRequired(): boolean { return !(this.db.prepare("SELECT password_hash FROM accounts WHERE role='admin' ORDER BY created_at LIMIT 1").get() as Row | undefined)?.password_hash; }

  levelRules(): AccessLevelRule[] {
    const rows = this.db.prepare('SELECT level, name, can_submit FROM access_level_rules ORDER BY level ASC').all() as Row[];
    if (!rows.length) return DEFAULT_LEVEL_RULES.map((rule) => ({ ...rule }));
    return rows.map((row) => ({
      level: normalizeLevel(Number(row.level)),
      name: String(row.name),
      canSubmit: Number(row.can_submit ?? 0) !== 0,
    }));
  }

  updateLevelRules(input: Array<{ level: AccessLevel; name?: string; canSubmit: boolean }>): AccessLevelRule[] {
    if (!Array.isArray(input) || input.length === 0) throw new Error('请提供要更新的等级规则。');
    const existing = this.ruleMap();
    const update = this.db.prepare('UPDATE access_level_rules SET name=?, can_submit=?, updated_at=? WHERE level=?');
    const now = stamp();
    for (const item of input) {
      const level = normalizeLevel(item.level);
      if (typeof item.canSubmit !== 'boolean') throw new Error('提交权限必须是布尔值。');
      const current = existing.get(level) ?? DEFAULT_LEVEL_RULES[level - 1]!;
      const nextName = item.name !== undefined ? item.name.trim() : current.name;
      if (!nextName || Array.from(nextName).length > 20) throw new Error('等级名称需为 1–20 个字符。');
      update.run(nextName, item.canSubmit ? 1 : 0, now, level);
    }
    return this.levelRules();
  }

  getProfileById(id: string): AdminProfile | null {
    return this.profileById(id);
  }

  private profileById(id: string): AdminProfile | null {
    const row = this.db.prepare('SELECT id,username,display_name,role,access_level FROM accounts WHERE id=? AND removed_at IS NULL').get(id) as Row | undefined;
    if (!row) return null;
    const role: AccountRole = row.role === 'admin' ? 'admin' : 'member';
    if (role === 'admin') {
      return { id: String(row.id), username: String(row.username), name: String(row.display_name), role: 'admin', accessLevel: 3, accessLevelName: '管理员', canSubmit: true };
    }
    const rawLevel = Number(row.access_level ?? 1);
    const accessLevel: AccessLevel = rawLevel === 3 ? 3 : rawLevel === 2 ? 2 : 1;
    const rule = this.ruleMap().get(accessLevel) ?? DEFAULT_LEVEL_RULES[accessLevel - 1]!;
    return {
      id: String(row.id),
      username: String(row.username),
      name: String(row.display_name),
      role: 'member',
      accessLevel,
      accessLevelName: rule.name,
      canSubmit: rule.canSubmit,
    };
  }

  setup(name: string, password: string): AdminProfile {
    if (!this.setupRequired()) throw new Error('管理员已完成初始化。');
    this.validateCredentials(name, password);
    const salt = randomBytes(16).toString('hex');
    this.db.prepare("UPDATE accounts SET display_name=?,password_hash=?,password_salt=?,access_level=3,updated_at=? WHERE role='admin'").run(name.trim(), passwordHash(password, salt), salt, stamp());
    const profile = this.profileById('admin');
    if (!profile) throw new Error('管理员账号不存在。');
    return profile;
  }

  login(username: string, password: string): { session: string; profile: AdminProfile } | null {
    const row = this.db.prepare('SELECT * FROM accounts WHERE username=? COLLATE NOCASE AND removed_at IS NULL').get(username.trim()) as Row | undefined;
    if (!row?.password_hash) return null;
    const expected = Buffer.from(String(row.password_hash), 'hex');
    const actual = Buffer.from(passwordHash(password, String(row.password_salt)), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const profile = this.profileById(String(row.id));
    if (!profile) return null;
    const session = randomBytes(32).toString('base64url');
    const created = stamp(); const expires = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
    this.db.prepare('INSERT INTO auth_sessions(token_hash,account_id,created_at,expires_at) VALUES(?,?,?,?)').run(digest(session), profile.id, created, expires);
    return { session, profile };
  }

  session(raw: string | undefined): AdminProfile | null {
    if (!raw) return null;
    const hash = digest(raw);
    const row = this.db.prepare('SELECT account_id,expires_at FROM auth_sessions WHERE token_hash=?').get(hash) as Row | undefined;
    if (!row) return null;
    if (String(row.expires_at) <= stamp()) { this.db.prepare('DELETE FROM auth_sessions WHERE token_hash=?').run(hash); return null; }
    return this.profileById(String(row.account_id));
  }

  logout(raw: string | undefined): void { if (raw) this.db.prepare('DELETE FROM auth_sessions WHERE token_hash=?').run(digest(raw)); }

  updateProfile(accountId: string, currentPassword: string, name: string, newPassword?: string): AdminProfile {
    const row = this.db.prepare('SELECT password_hash,password_salt FROM accounts WHERE id=?').get(accountId) as Row | undefined;
    if (!row) throw new Error('账号不存在。');
    const actual = Buffer.from(passwordHash(currentPassword, String(row.password_salt)), 'hex');
    const expected = Buffer.from(String(row.password_hash), 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error('当前密码不正确。');
    if (!name.trim() || name.length > 80) throw new Error('名称需为 1–80 个字符。');
    if (newPassword !== undefined) this.validateCredentials(name, newPassword);
    if (newPassword) {
      const salt = randomBytes(16).toString('hex');
      this.db.prepare('UPDATE accounts SET display_name=?,password_hash=?,password_salt=?,updated_at=? WHERE id=?').run(name.trim(), passwordHash(newPassword, salt), salt, stamp(), accountId);
    } else this.db.prepare('UPDATE accounts SET display_name=?,updated_at=? WHERE id=?').run(name.trim(), stamp(), accountId);
    const profile = this.profileById(accountId);
    if (!profile) throw new Error('账号不存在。');
    return profile;
  }

  createMember(username: string, name: string, password: string, accessLevel: AccessLevel = 1): AccountSummary {
    const level = normalizeLevel(accessLevel);
    this.validateCredentials(name, password);
    const cleanUsername = username.trim();
    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(cleanUsername)) throw new Error('登录账号需为 3–40 位字母、数字、点、下划线或连字符。');
    const rule = this.ruleMap().get(level) ?? DEFAULT_LEVEL_RULES[level - 1]!;
    const salt = randomBytes(16).toString('hex');
    const id = randomBytes(16).toString('hex');
    const createdAt = stamp();
    this.db.prepare("INSERT INTO accounts(id,username,display_name,role,can_submit,access_level,password_hash,password_salt,created_at,updated_at) VALUES(?,?,?,'member',?,?,?,?,?,?)")
      .run(id, cleanUsername, name.trim(), rule.canSubmit ? 1 : 0, level, passwordHash(password, salt), salt, createdAt, createdAt);
    return { id, username: cleanUsername, name: name.trim(), role: 'member', accessLevel: level, accessLevelName: rule.name, canSubmit: rule.canSubmit, createdAt };
  }

  accounts(): AccountSummary[] {
    const rules = this.ruleMap();
    return (this.db.prepare("SELECT id,username,display_name,role,access_level,created_at FROM accounts WHERE role='member' AND removed_at IS NULL ORDER BY created_at DESC").all() as Row[])
      .map((row) => {
        const rawLevel = Number(row.access_level ?? 1);
        const accessLevel: AccessLevel = rawLevel === 3 ? 3 : rawLevel === 2 ? 2 : 1;
        const rule = rules.get(accessLevel) ?? DEFAULT_LEVEL_RULES[accessLevel - 1]!;
        return {
          id: String(row.id),
          username: String(row.username),
          name: String(row.display_name),
          role: 'member',
          accessLevel,
          accessLevelName: rule.name,
          canSubmit: rule.canSubmit,
          createdAt: String(row.created_at),
        };
      });
  }

  updateMemberLevel(accountId: string, accessLevel: AccessLevel): AccountSummary {
    const level = normalizeLevel(accessLevel);
    const row = this.db.prepare("SELECT id,username,display_name,created_at FROM accounts WHERE id=? AND role='member' AND removed_at IS NULL").get(accountId) as Row | undefined;
    if (!row) throw new Error('成员账号不存在或已移除。');
    const rule = this.ruleMap().get(level) ?? DEFAULT_LEVEL_RULES[level - 1]!;
    this.db.prepare('UPDATE accounts SET access_level=?,can_submit=?,updated_at=? WHERE id=?').run(level, rule.canSubmit ? 1 : 0, stamp(), accountId);
    return {
      id: String(row.id),
      username: String(row.username),
      name: String(row.display_name),
      role: 'member',
      accessLevel: level,
      accessLevelName: rule.name,
      canSubmit: rule.canSubmit,
      createdAt: String(row.created_at),
    };
  }

  resetMemberPassword(accountId: string, password: string): void {
    const account = this.db.prepare("SELECT id FROM accounts WHERE id=? AND role='member' AND removed_at IS NULL").get(accountId) as Row | undefined;
    if (!account) throw new Error('成员账号不存在或已移除。');
    this.validateCredentials('成员', password);
    const salt = randomBytes(16).toString('hex');
    this.db.prepare('UPDATE accounts SET password_hash=?,password_salt=?,updated_at=? WHERE id=?').run(passwordHash(password, salt), salt, stamp(), accountId);
    this.db.prepare('DELETE FROM auth_sessions WHERE account_id=?').run(accountId);
  }

  removeMember(accountId: string): void {
    const account = this.db.prepare("SELECT id FROM accounts WHERE id=? AND role='member' AND removed_at IS NULL").get(accountId) as Row | undefined;
    if (!account) throw new Error('成员账号不存在或已移除。');
    const removedAt = stamp();
    this.db.prepare('UPDATE accounts SET removed_at=?,updated_at=? WHERE id=?').run(removedAt, removedAt, accountId);
    this.db.prepare('DELETE FROM auth_sessions WHERE account_id=?').run(accountId);
  }

  private validateCredentials(name: string, password: string): void {
    if (!name.trim() || name.length > 80) throw new Error('名称需为 1–80 个字符。');
    if (password.length < 12 || password.length > 256) throw new Error('密码至少 12 位，最多 256 位。');
  }
}
