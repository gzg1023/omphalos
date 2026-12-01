import type { AccessLevel } from './skill.js';

export type TokenScope = 'skillhub:read' | 'mcp_hub:invoke' | 'new_api:chat';
export type ExternalServiceKey = 'skillhub' | 'mcp_hub' | 'new_api';

export interface PersonalTokenView {
  id: string;
  name: string;
  token: string;
  prefix: string;
  scopes: TokenScope[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

export interface ServiceBindingSummary {
  serviceKey: ExternalServiceKey;
  externalUserId: string | null;
  roleOrLevel: string | null;
  hasUpstreamSecret: boolean;
  updatedAt: string;
}

export interface Principal {
  authType: 'session' | 'token';
  userId: string;
  username: string;
  name: string;
  role: 'admin' | 'member';
  accessLevel: AccessLevel;
  accessLevelName: string;
  canSubmit: boolean;
  scopes: TokenScope[];
  tokenId?: string;
}
