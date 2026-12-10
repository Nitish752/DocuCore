import type { NextFunction, Request, Response } from 'express';
import type { RbacRole } from '../../shared/types.ts';
import type { DatabaseContext, TenantQueryFn } from '../db/client.ts';
import { ForbiddenError, UnauthorizedError } from '../lib/errors.ts';
import { hashApiKey, verifySessionToken } from './crypto.ts';

export interface AuthContext {
  actorType: 'USER' | 'API_KEY';
  userId?: string;
  apiKeyId?: string;
  tenantId: string;
  role: RbacRole;
  email?: string;
  scopes: string[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

const ROLE_DEFAULT_SCOPES: Record<RbacRole, string[]> = {
  OWNER: ['*'],
  ADMIN: [
    'documents:read',
    'documents:write',
    'review:write',
    'schemas:read',
    'schemas:write',
    'exports:read',
    'webhooks:write',
    'org:admin',
  ],
  REVIEWER: ['documents:read', 'documents:write', 'review:write', 'schemas:read', 'exports:read'],
  ANALYST: ['documents:read', 'schemas:read', 'exports:read'],
  VIEWER: ['documents:read', 'schemas:read'],
};

export function createAuthMiddleware(db: DatabaseContext) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new UnauthorizedError('Missing Bearer authentication token');
      }

      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        throw new UnauthorizedError('Empty Bearer token');
      }

      if (token.startsWith('edip_live_')) {
        const keyHash = hashApiKey(token);
        const rows = await db.queryRaw<{
          id: string;
          tenant_id: string;
          scopes: string[];
          revoked_at: string | null;
          expires_at: string | null;
        }>(
          `SELECT id, tenant_id, scopes, revoked_at, expires_at
           FROM api_keys
           WHERE key_hash = $1
           LIMIT 1`,
          [keyHash],
        );

        if (rows.length === 0) {
          throw new UnauthorizedError('Invalid API key');
        }

        const keyRow = rows[0];
        if (keyRow.revoked_at) {
          throw new UnauthorizedError('API key has been revoked');
        }
        if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() < Date.now()) {
          throw new UnauthorizedError('API key has expired');
        }

        req.auth = {
          actorType: 'API_KEY',
          apiKeyId: keyRow.id,
          tenantId: keyRow.tenant_id,
          role: 'ADMIN',
          scopes: Array.isArray(keyRow.scopes) ? keyRow.scopes : [],
        };
        next();
        return;
      }

      const payload = verifySessionToken(token);
      if (!payload) {
        throw new UnauthorizedError('Invalid or expired session token');
      }

      const memberships = await db.queryRaw<{ role: RbacRole; is_active: boolean }>(
        `SELECT m.role, u.is_active
         FROM memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.user_id = $1 AND m.tenant_id = $2
         LIMIT 1`,
        [payload.sub, payload.tid],
      );

      if (memberships.length === 0 || !memberships[0].is_active) {
        throw new UnauthorizedError('Account or organization membership is inactive');
      }

      const role = memberships[0].role;
      req.auth = {
        actorType: 'USER',
        userId: payload.sub,
        tenantId: payload.tid,
        role,
        email: payload.email,
        scopes: ROLE_DEFAULT_SCOPES[role] ?? ['documents:read'],
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(...allowedRoles: RbacRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    if (req.auth.actorType === 'API_KEY') {
      next(new ForbiddenError('API keys cannot perform interactive user-role operations'));
      return;
    }
    if (!allowedRoles.includes(req.auth.role)) {
      next(new ForbiddenError(`Requires one of roles: ${allowedRoles.join(', ')}`));
      return;
    }
    next();
  };
}

export function requireScope(requiredScope: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    const scopes = req.auth.scopes;
    if (scopes.includes('*') || scopes.includes(requiredScope)) {
      next();
      return;
    }
    next(new ForbiddenError(`Missing required permission scope: ${requiredScope}`));
  };
}

export async function recordAuditLog(
  txQuery: TenantQueryFn,
  params: {
    tenantId: string;
    actorType: 'USER' | 'API_KEY' | 'SYSTEM';
    actorId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    diff?: Record<string, unknown>;
  },
): Promise<void> {
  await txQuery(
    `INSERT INTO audit_logs (tenant_id, actor_type, actor_id, action, resource_type, resource_id, diff_jsonb)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      params.tenantId,
      params.actorType,
      params.actorId,
      params.action,
      params.resourceType,
      params.resourceId,
      JSON.stringify(params.diff ?? {}),
    ],
  );
}
