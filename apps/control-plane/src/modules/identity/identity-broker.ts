import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ExternalServiceKey, PersonalTokenView, Principal, ServiceBindingSummary, TokenScope } from '@omphalos/contracts';
import { identityTokenBrokerMigration } from '../../migrations/012_identity_token_broker.js';
import type { AdminProfile, AuthService } from '../auth/auth-service.js';

type Row = Record<string, unknown>;
const TOKEN_PREFIX = 'skh_';
const DEFAULT_SCOPES: TokenScope[] = ['skillhub:read'];
const VALID_SCOPES = new Set<TokenScope>(['skillhub:read', 'mcp_hub:invoke', 'new_api:chat']);

const stamp = (): string => new Date().toISOString();
const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

function loadOrCreateMasterKey(storageRoot: string): Buffer {
  const fromEnv = process.env.OMPHALOS_BROKER_KEY?.trim();
  if (fromEnv) return createHash('sha256').update(fromEnv).digest();
  const keyPath = path.join(storageRoot, '.broker-key');
  if (existsSync(keyPath)) {
    const raw = readFileSync(keyPath, 'utf8').trim();
    if (raw.length >= 32) return createHash('sha256').update(raw).digest();
  }
  const generated = randomBytes(32).toString('hex');
  writeFileSync(keyPath, `${generated}\n`, { mode: 0o600 });
  return createHash('sha256').update(generated).digest();
}

function encryptSecret(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptSecret(payload: string, key: Buffer): string {
  const parts = payload.split('.');
  if (parts.length !== 3) throw new Error('凭据密文格式无效。');
  const [ivRaw, tagRaw, dataRaw] = parts as [string, string, string];
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivRaw, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagRaw, 'base64url'));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataRaw, 'base64url')), decipher.final()]);
  return decrypted.toString('utf8');
}

function parseScopes(raw: unknown): TokenScope[] {
  if (typeof raw !== 'string') return [...DEFAULT_SCOPES];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_SCOPES];
    const scopes = parsed.filter((item): item is TokenScope => typeof item === 'string' && VALID_SCOPES.has(item as TokenScope));
    return scopes.length ? scopes : [...DEFAULT_SCOPES];
  } catch {
    return [...DEFAULT_SCOPES];
  }
}

function profileToPrincipal(profile: AdminProfile, authType: 'session' | 'token', scopes: TokenScope[], tokenId?: string): Principal {
  return {
    authType,
    userId: profile.id,
    username: profile.username,
    name: profile.name,
    role: profile.role,
    accessLevel: profile.accessLevel,
    accessLevelName: profile.accessLevelName,
    canSubmit: profile.canSubmit,
    scopes,
    ...(tokenId ? { tokenId } : {}),
  };
}

export function extractBearerToken(authorizationHeader: string | undefined): string | undefined {
  if (!authorizationHeader) return undefined;
  const match = /^\s*Bearer\s+(.+?)\s*$/i.exec(authorizationHeader);
  const token = match?.[1]?.trim();
  return token || undefined;
}

/** 统一身份与凭证中间层：统一管理个人 Token、作用域校验与多系统用户绑定。 */
export class IdentityBroker {
  private readonly db: DatabaseSync;
  private readonly masterKey: Buffer;
  private readonly auth: AuthService;

  constructor(options: { storageRoot: string; databasePath: string; auth: AuthService }) {
    this.auth = options.auth;
    this.masterKey = loadOrCreateMasterKey(options.storageRoot);
    this.db = new DatabaseSync(options.databasePath);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);');
    if (!this.db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get('012_identity_token_broker')) {
      this.db.exec(identityTokenBrokerMigration);
      this.db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)').run('012_identity_token_broker', stamp());
    }
  }

  close(): void {
    this.db.close();
  }

  syncSkillHubBinding(profile: AdminProfile): void {
    const now = stamp();
    const roleOrLevel = profile.role === 'admin' ? 'admin' : `L${profile.accessLevel}`;
    this.db.prepare(`
      INSERT INTO user_service_bindings(user_id, service_key, external_user_id, role_or_level, encrypted_secret, created_at, updated_at)
      VALUES(?, 'skillhub', ?, ?, NULL, ?, ?)
      ON CONFLICT(user_id, service_key) DO UPDATE SET
        external_user_id=excluded.external_user_id,
        role_or_level=excluded.role_or_level,
        updated_at=excluded.updated_at
    `).run(profile.id, profile.id, roleOrLevel, now, now);
  }

  upsertServiceBinding(input: {
    userId: string;
    serviceKey: ExternalServiceKey;
    externalUserId?: string | null;
    roleOrLevel?: string | null;
    upstreamSecret?: string | null;
  }): ServiceBindingSummary {
    const profile = this.auth.getProfileById(input.userId);
    if (!profile) throw new Error('用户账号不存在或已移除。');
    const now = stamp();
    const encrypted = input.upstreamSecret ? encryptSecret(input.upstreamSecret, this.masterKey) : null;
    this.db.prepare(`
      INSERT INTO user_service_bindings(user_id, service_key, external_user_id, role_or_level, encrypted_secret, created_at, updated_at)
      VALUES(?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, service_key) DO UPDATE SET
        external_user_id=COALESCE(excluded.external_user_id, user_service_bindings.external_user_id),
        role_or_level=COALESCE(excluded.role_or_level, user_service_bindings.role_or_level),
        encrypted_secret=CASE WHEN ? THEN excluded.encrypted_secret ELSE user_service_bindings.encrypted_secret END,
        updated_at=excluded.updated_at
    `).run(
      input.userId,
      input.serviceKey,
      input.externalUserId ?? null,
      input.roleOrLevel ?? null,
      encrypted,
      now,
      now,
      input.upstreamSecret !== undefined ? 1 : 0,
    );
    const row = this.db.prepare('SELECT service_key, external_user_id, role_or_level, encrypted_secret, updated_at FROM user_service_bindings WHERE user_id=? AND service_key=?')
      .get(input.userId, input.serviceKey) as Row;
    return {
      serviceKey: String(row.service_key) as ExternalServiceKey,
      externalUserId: row.external_user_id ? String(row.external_user_id) : null,
      roleOrLevel: row.role_or_level ? String(row.role_or_level) : null,
      hasUpstreamSecret: Boolean(row.encrypted_secret),
      updatedAt: String(row.updated_at),
    };
  }

  listServiceBindings(userId: string): ServiceBindingSummary[] {
    const profile = this.auth.getProfileById(userId);
    if (profile) this.syncSkillHubBinding(profile);
    const rows = this.db.prepare('SELECT service_key, external_user_id, role_or_level, encrypted_secret, updated_at FROM user_service_bindings WHERE user_id=? ORDER BY service_key ASC').all(userId) as Row[];
    return rows.map((row) => ({
      serviceKey: String(row.service_key) as ExternalServiceKey,
      externalUserId: row.external_user_id ? String(row.external_user_id) : null,
      roleOrLevel: row.role_or_level ? String(row.role_or_level) : null,
      hasUpstreamSecret: Boolean(row.encrypted_secret),
      updatedAt: String(row.updated_at),
    }));
  }

  resolveUpstreamSecret(userId: string, serviceKey: ExternalServiceKey): string | null {
    const row = this.db.prepare('SELECT encrypted_secret FROM user_service_bindings WHERE user_id=? AND service_key=?').get(userId, serviceKey) as Row | undefined;
    if (!row?.encrypted_secret) return null;
    return decryptSecret(String(row.encrypted_secret), this.masterKey);
  }

  private issueToken(profile: AdminProfile, name = '默认个人 Token', scopes: TokenScope[] = DEFAULT_SCOPES): PersonalTokenView {
    this.syncSkillHubBinding(profile);
    const rawToken = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    const id = randomBytes(16).toString('hex');
    const prefix = rawToken.slice(0, 12);
    const hash = sha256Hex(rawToken);
    const encrypted = encryptSecret(rawToken, this.masterKey);
    const createdAt = stamp();
    this.db.prepare(`
      INSERT INTO api_tokens(id, user_id, name, token_prefix, token_hash, token_encrypted, scopes_json, expires_at, last_used_at, revoked_at, created_at)
      VALUES(?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)
    `).run(id, profile.id, name, prefix, hash, encrypted, JSON.stringify(scopes), createdAt);
    return {
      id,
      name,
      token: rawToken,
      prefix,
      scopes: [...scopes],
      createdAt,
      lastUsedAt: null,
      expiresAt: null,
    };
  }

  getOrCreatePersonalToken(userId: string): PersonalTokenView {
    const profile = this.auth.getProfileById(userId);
    if (!profile) throw new Error('用户账号不存在或已移除。');
    this.syncSkillHubBinding(profile);
    const now = stamp();
    const row = this.db.prepare(`
      SELECT id, name, token_prefix, token_encrypted, scopes_json, expires_at, last_used_at, created_at
      FROM api_tokens
      WHERE user_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY created_at DESC LIMIT 1
    `).get(userId, now) as Row | undefined;
    if (!row) return this.issueToken(profile);
    try {
      const token = decryptSecret(String(row.token_encrypted), this.masterKey);
      return {
        id: String(row.id),
        name: String(row.name),
        token,
        prefix: String(row.token_prefix),
        scopes: parseScopes(row.scopes_json),
        createdAt: String(row.created_at),
        lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
        expiresAt: row.expires_at ? String(row.expires_at) : null,
      };
    } catch {
      // 主密钥变更导致旧密文不可解时，安全轮换新 Token
      return this.rotatePersonalToken(userId);
    }
  }

  rotatePersonalToken(userId: string): PersonalTokenView {
    const profile = this.auth.getProfileById(userId);
    if (!profile) throw new Error('用户账号不存在或已移除。');
    this.revokeUserTokens(userId);
    return this.issueToken(profile);
  }

  revokeUserTokens(userId: string): void {
    const now = stamp();
    this.db.prepare('UPDATE api_tokens SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').run(now, userId);
  }

  verifySession(rawSessionCookie: string | undefined): Principal | null {
    const profile = this.auth.session(rawSessionCookie);
    if (!profile) return null;
    return profileToPrincipal(profile, 'session', ['skillhub:read']);
  }

  verifyBearerToken(rawToken: string | undefined, requiredScope: TokenScope = 'skillhub:read'): Principal | null {
    if (!rawToken || !rawToken.startsWith(TOKEN_PREFIX) || rawToken.length < 24 || rawToken.length > 256) return null;
    const hash = sha256Hex(rawToken);
    const row = this.db.prepare(`
      SELECT id, user_id, scopes_json, expires_at, revoked_at
      FROM api_tokens
      WHERE token_hash=?
    `).get(hash) as Row | undefined;
    if (!row || row.revoked_at) return null;
    const now = stamp();
    if (row.expires_at && String(row.expires_at) <= now) return null;
    const scopes = parseScopes(row.scopes_json);
    if (!scopes.includes(requiredScope)) return null;
    const profile = this.auth.getProfileById(String(row.user_id));
    if (!profile) return null;
    this.db.prepare('UPDATE api_tokens SET last_used_at=? WHERE id=?').run(now, String(row.id));
    return profileToPrincipal(profile, 'token', scopes, String(row.id));
  }
}
