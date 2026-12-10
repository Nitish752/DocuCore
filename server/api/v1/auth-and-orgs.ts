import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { RBAC_ROLES, type RbacRole } from '../../../shared/types.ts';
import { hashPassword, signSessionToken, verifyPassword } from '../../auth/crypto.ts';
import {
  createAuthMiddleware,
  recordAuditLog,
  requireRole,
} from '../../auth/middleware.ts';
import type { DatabaseContext } from '../../db/client.ts';
import { seedDefaultTenantSchemas } from '../../db/seed-tenant.ts';
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../../lib/errors.ts';

const registerSchema = z.object({
  organizationName: z.string().trim().min(2).max(120),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1).max(128),
});

const addMemberSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  fullName: z.string().trim().min(2).max(120),
  password: z.string().min(8).max(128),
  role: z.enum(RBAC_ROLES),
});

const updateRoleSchema = z.object({
  role: z.enum(RBAC_ROLES),
});

const updateSettingsSchema = z.object({
  retentionDaysDefault: z.number().int().min(0).max(3650).optional(),
  stpEnabled: z.boolean().optional(),
  maskSensitivePaymentFields: z.boolean().optional(),
  mandatoryReviewAmountThreshold: z.number().min(0).max(10000000).optional(),
});

function toSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'org'}-${suffix}`;
}

export function createAuthAndOrgRouter(db: DatabaseContext): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.post('/auth/register', async (req, res, next) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError('Invalid registration payload', parsed.error.issues.map((i) => ({
          field: i.path.join('.'),
          reason: i.message,
        })));
      }

      const { organizationName, fullName, email, password } = parsed.data;
      const existingUsers = await db.queryRaw<{ id: string }>(
        'SELECT id FROM users WHERE email = $1 LIMIT 1',
        [email],
      );
      if (existingUsers.length > 0) {
        throw new ConflictError('An account with this email already exists');
      }

      const passwordHash = await hashPassword(password);
      const slug = toSlug(organizationName);
      const defaultSettings = {
        stpEnabled: true,
        maskSensitivePaymentFields: true,
        mandatoryReviewAmountThreshold: 10000,
      };

      const orgRows = await db.queryRaw<{
        id: string;
        name: string;
        slug: string;
        plan_tier: string;
        monthly_page_quota: number;
        retention_days_default: number;
        settings_jsonb: Record<string, unknown>;
      }>(
        `INSERT INTO organizations (name, slug, settings_jsonb)
         VALUES ($1, $2, $3::jsonb)
         RETURNING id, name, slug, plan_tier, monthly_page_quota, retention_days_default, settings_jsonb`,
        [organizationName, slug, JSON.stringify(defaultSettings)],
      );
      const org = orgRows[0];

      const userRows = await db.queryRaw<{ id: string; email: string; full_name: string }>(
        `INSERT INTO users (email, password_hash, full_name)
         VALUES ($1, $2, $3)
         RETURNING id, email, full_name`,
        [email, passwordHash, fullName],
      );
      const user = userRows[0];

      await db.withTenantContext(org.id, async (txQuery) => {
        await txQuery(
          `INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1, $2, 'OWNER')`,
          [org.id, user.id],
        );
        await seedDefaultTenantSchemas(txQuery, org.id);
        await recordAuditLog(txQuery, {
          tenantId: org.id,
          actorType: 'USER',
          actorId: user.id,
          action: 'ORGANIZATION_REGISTERED',
          resourceType: 'organization',
          resourceId: org.id,
          diff: { organizationName, ownerEmail: email },
        });
      });

      const token = signSessionToken({
        sub: user.id,
        tid: org.id,
        role: 'OWNER',
        email: user.email,
      });

      res.status(201).json({
        token,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          role: 'OWNER' as RbacRole,
        },
        organization: {
          id: org.id,
          name: org.name,
          slug: org.slug,
          planTier: org.plan_tier,
          monthlyPageQuota: org.monthly_page_quota,
          retentionDaysDefault: org.retention_days_default,
          settings: org.settings_jsonb,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/login', async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new ValidationError('Invalid login credentials payload');
      }

      const { email, password } = parsed.data;
      const users = await db.queryRaw<{
        id: string;
        email: string;
        full_name: string;
        password_hash: string;
        is_active: boolean;
      }>(
        'SELECT id, email, full_name, password_hash, is_active FROM users WHERE email = $1 LIMIT 1',
        [email],
      );

      if (users.length === 0 || !users[0].is_active) {
        throw new UnauthorizedError('Invalid email or password');
      }

      const user = users[0];
      const valid = await verifyPassword(password, user.password_hash);
      if (!valid) {
        throw new UnauthorizedError('Invalid email or password');
      }

      const memberships = await db.queryRaw<{
        tenant_id: string;
        role: RbacRole;
        org_name: string;
        org_slug: string;
        plan_tier: string;
        monthly_page_quota: number;
        retention_days_default: number;
        settings_jsonb: Record<string, unknown>;
      }>(
        `SELECT m.tenant_id, m.role, o.name AS org_name, o.slug AS org_slug,
                o.plan_tier, o.monthly_page_quota, o.retention_days_default, o.settings_jsonb
         FROM memberships m
         JOIN organizations o ON o.id = m.tenant_id
         WHERE m.user_id = $1
         ORDER BY m.created_at ASC
         LIMIT 1`,
        [user.id],
      );

      if (memberships.length === 0) {
        throw new ForbiddenError('User does not belong to an active organization');
      }

      const m = memberships[0];
      await db.queryRaw('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
      await db.withTenantContext(m.tenant_id, async (txQuery) => {
        await recordAuditLog(txQuery, {
          tenantId: m.tenant_id,
          actorType: 'USER',
          actorId: user.id,
          action: 'USER_LOGIN',
          resourceType: 'user',
          resourceId: user.id,
        });
      });

      const token = signSessionToken({
        sub: user.id,
        tid: m.tenant_id,
        role: m.role,
        email: user.email,
      });

      res.json({
        token,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          role: m.role,
        },
        organization: {
          id: m.tenant_id,
          name: m.org_name,
          slug: m.org_slug,
          planTier: m.plan_tier,
          monthlyPageQuota: m.monthly_page_quota,
          retentionDaysDefault: m.retention_days_default,
          settings: m.settings_jsonb,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/auth/me', requireAuth, async (req, res, next) => {
    try {
      const auth = req.auth!;
      const orgRows = await db.queryRaw<{
        id: string;
        name: string;
        slug: string;
        plan_tier: string;
        monthly_page_quota: number;
        retention_days_default: number;
        settings_jsonb: Record<string, unknown>;
      }>(
        `SELECT id, name, slug, plan_tier, monthly_page_quota, retention_days_default, settings_jsonb
         FROM organizations WHERE id = $1 LIMIT 1`,
        [auth.tenantId],
      );
      if (orgRows.length === 0) {
        throw new NotFoundError('Organization not found');
      }
      const org = orgRows[0];

      let fullName = 'API Service Key';
      if (auth.userId) {
        const u = await db.queryRaw<{ full_name: string }>(
          'SELECT full_name FROM users WHERE id = $1 LIMIT 1',
          [auth.userId],
        );
        if (u.length > 0) {
          fullName = u[0].full_name;
        }
      }

      res.json({
        user: {
          id: auth.userId ?? auth.apiKeyId,
          email: auth.email ?? null,
          fullName,
          role: auth.role,
          actorType: auth.actorType,
        },
        organization: {
          id: org.id,
          name: org.name,
          slug: org.slug,
          planTier: org.plan_tier,
          monthlyPageQuota: org.monthly_page_quota,
          retentionDaysDefault: org.retention_days_default,
          settings: org.settings_jsonb,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/organizations/members', requireAuth, async (req, res, next) => {
    try {
      const tenantId = req.auth!.tenantId;
      const members = await db.withTenantContext(tenantId, async (txQuery) => {
        return txQuery<{
          id: string;
          user_id: string;
          role: RbacRole;
          created_at: string;
          email: string;
          full_name: string;
          is_active: boolean;
        }>(
          `SELECT m.id, m.user_id, m.role, m.created_at, u.email, u.full_name, u.is_active
           FROM memberships m
           JOIN users u ON u.id = m.user_id
           ORDER BY m.created_at ASC`,
        );
      });
      res.json({ members });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/organizations/members',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req, res, next) => {
      try {
        const parsed = addMemberSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError('Invalid member creation payload');
        }
        const { email, fullName, password, role } = parsed.data;
        if (role === 'OWNER' && req.auth!.role !== 'OWNER') {
          throw new ForbiddenError('Only an OWNER can assign OWNER role');
        }

        const existing = await db.queryRaw<{ id: string }>(
          'SELECT id FROM users WHERE email = $1 LIMIT 1',
          [email],
        );
        if (existing.length > 0) {
          throw new ConflictError('A user with this email already exists');
        }

        const passwordHash = await hashPassword(password);
        const insertedUser = await db.queryRaw<{ id: string }>(
          `INSERT INTO users (email, password_hash, full_name)
           VALUES ($1, $2, $3) RETURNING id`,
          [email, passwordHash, fullName],
        );
        const newUserId = insertedUser[0].id;
        const tenantId = req.auth!.tenantId;

        const membership = await db.withTenantContext(tenantId, async (txQuery) => {
          const rows = await txQuery<{ id: string; role: RbacRole; created_at: string }>(
            `INSERT INTO memberships (tenant_id, user_id, role)
             VALUES ($1, $2, $3)
             RETURNING id, role, created_at`,
            [tenantId, newUserId, role],
          );
          await recordAuditLog(txQuery, {
            tenantId,
            actorType: 'USER',
            actorId: req.auth!.userId!,
            action: 'MEMBER_ADDED',
            resourceType: 'membership',
            resourceId: rows[0].id,
            diff: { email, role },
          });
          return rows[0];
        });

        res.status(201).json({
          member: {
            id: membership.id,
            user_id: newUserId,
            email,
            full_name: fullName,
            role: membership.role,
            is_active: true,
            created_at: membership.created_at,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/organizations/members/:memberId',
    requireAuth,
    requireRole('OWNER'),
    async (req, res, next) => {
      try {
        const parsed = updateRoleSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError('Invalid role update payload');
        }
        const tenantId = req.auth!.tenantId;
        const { memberId } = req.params;

        const updated = await db.withTenantContext(tenantId, async (txQuery) => {
          const current = await txQuery<{ id: string; role: RbacRole }>(
            'SELECT id, role FROM memberships WHERE id = $1 LIMIT 1',
            [memberId],
          );
          if (current.length === 0) {
            throw new NotFoundError('Membership not found');
          }
          if (current[0].role === 'OWNER' && parsed.data.role !== 'OWNER') {
            const owners = await txQuery<{ count: string }>(
              "SELECT COUNT(*)::text AS count FROM memberships WHERE role = 'OWNER'",
            );
            if (Number(owners[0].count) <= 1) {
              throw new ConflictError('Cannot downgrade the sole organization OWNER');
            }
          }

          const rows = await txQuery<{ id: string; role: RbacRole }>(
            'UPDATE memberships SET role = $1 WHERE id = $2 RETURNING id, role',
            [parsed.data.role, memberId],
          );
          await recordAuditLog(txQuery, {
            tenantId,
            actorType: 'USER',
            actorId: req.auth!.userId!,
            action: 'MEMBER_ROLE_UPDATED',
            resourceType: 'membership',
            resourceId: memberId,
            diff: { previousRole: current[0].role, newRole: parsed.data.role },
          });
          return rows[0];
        });

        res.json({ member: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/organizations/settings',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req, res, next) => {
      try {
        const parsed = updateSettingsSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError('Invalid organization settings payload');
        }
        const tenantId = req.auth!.tenantId;

        const orgRows = await db.queryRaw<{
          retention_days_default: number;
          settings_jsonb: Record<string, unknown>;
        }>('SELECT retention_days_default, settings_jsonb FROM organizations WHERE id = $1 LIMIT 1', [
          tenantId,
        ]);
        if (orgRows.length === 0) {
          throw new NotFoundError('Organization not found');
        }

        const currentSettings = orgRows[0].settings_jsonb ?? {};
        const nextSettings = {
          ...currentSettings,
          ...(parsed.data.stpEnabled !== undefined ? { stpEnabled: parsed.data.stpEnabled } : {}),
          ...(parsed.data.maskSensitivePaymentFields !== undefined
            ? { maskSensitivePaymentFields: parsed.data.maskSensitivePaymentFields }
            : {}),
          ...(parsed.data.mandatoryReviewAmountThreshold !== undefined
            ? { mandatoryReviewAmountThreshold: parsed.data.mandatoryReviewAmountThreshold }
            : {}),
        };
        const nextRetention =
          parsed.data.retentionDaysDefault ?? orgRows[0].retention_days_default;

        await db.queryRaw(
          'UPDATE organizations SET retention_days_default = $1, settings_jsonb = $2::jsonb WHERE id = $3',
          [nextRetention, JSON.stringify(nextSettings), tenantId],
        );

        await db.withTenantContext(tenantId, async (txQuery) => {
          await recordAuditLog(txQuery, {
            tenantId,
            actorType: 'USER',
            actorId: req.auth!.userId!,
            action: 'ORGANIZATION_SETTINGS_UPDATED',
            resourceType: 'organization',
            resourceId: tenantId,
            diff: { retentionDaysDefault: nextRetention, settings: nextSettings },
          });
        });

        res.json({
          retentionDaysDefault: nextRetention,
          settings: nextSettings,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/audit-logs',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'ANALYST'),
    async (req, res, next) => {
      try {
        const tenantId = req.auth!.tenantId;
        const limit = Math.min(Math.max(Number(req.query.limit ?? 50), 1), 200);
        const logs = await db.withTenantContext(tenantId, async (txQuery) => {
          return txQuery(
            `SELECT id, actor_type, actor_id, action, resource_type, resource_id, diff_jsonb, created_at
             FROM audit_logs
             ORDER BY id DESC
             LIMIT $1`,
            [limit],
          );
        });
        res.json({ logs });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
