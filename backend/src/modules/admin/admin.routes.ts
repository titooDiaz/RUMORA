import { Hono } from 'hono';
import { z } from 'zod';
import type { AdminRoleType, AppBindings } from '../../types';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors';
import { generateId, timingSafeEqual } from '../../shared/crypto';
import { requireAdminRole, requireAuth } from '../../middleware/auth';
import { rateLimit } from '../../middleware/rateLimit';
import { getQuotaSnapshot } from '../../middleware/quota';
import { writeAuditLog } from '../../shared/audit';

export const adminRoutes = new Hono<AppBindings>();

/**
 * POST /api/v1/admin/bootstrap
 * Secure one-time bootstrap for the primary super_admin account (`miguelitodiaz169`).
 * - Requires authenticated session (Google OAuth or dev in dev/test).
 * - Requires exact expected username (`ADMIN_BOOTSTRAP_USERNAME`, default `miguelitodiaz169`).
 * - Requires one-time secret `ADMIN_BOOTSTRAP_SECRET` verified in constant time.
 * - Fails permanently once any active `super_admin` already exists.
 * - Always writes an immutable audit log.
 */
adminRoutes.post(
  '/bootstrap',
  requireAuth,
  rateLimit({ keyPrefix: 'admin_bootstrap', maxRequests: 5, windowMs: 300_000 }),
  async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({ bootstrapSecret: z.string().min(8) }).safeParse(body);
    if (!parsed.success) throw badRequest('Se requiere bootstrapSecret válido');

    const expectedSecret = c.env.ADMIN_BOOTSTRAP_SECRET;
    if (!expectedSecret || expectedSecret.length < 8) {
      throw forbidden('El secreto de bootstrap administrativo no está configurado en el servidor');
    }

    const existingSuper = await c.env.DB.prepare(
      `SELECT id FROM admin_roles WHERE role = 'super_admin' AND revoked_at IS NULL LIMIT 1`
    ).first();
    if (existingSuper) {
      throw conflict('El bootstrap inicial ya fue ejecutado. Asigna nuevos roles desde el panel administrativo.');
    }

    const expectedUsername = (c.env.ADMIN_BOOTSTRAP_USERNAME || 'miguelitodiaz169').toLowerCase();
    if (user.username.toLowerCase() !== expectedUsername) {
      await writeAuditLog(c.env.DB, {
        actorId: user.id,
        action: 'admin_bootstrap_rejected_wrong_user',
        targetType: 'admin_role',
        metadata: { attemptedUsername: user.username },
        ipHash: c.get('ipHash'),
      });
      throw forbidden('Esta cuenta no está autorizada para el bootstrap administrativo inicial');
    }

    if (!timingSafeEqual(parsed.data.bootstrapSecret, expectedSecret)) {
      await writeAuditLog(c.env.DB, {
        actorId: user.id,
        action: 'admin_bootstrap_rejected_bad_secret',
        targetType: 'admin_role',
        ipHash: c.get('ipHash'),
      });
      throw forbidden('Secreto de bootstrap incorrecto');
    }

    const roleId = generateId('adm');
    await c.env.DB.prepare(
      `INSERT INTO admin_roles (id, user_id, role, granted_by) VALUES (?, ?, 'super_admin', ?)`
    )
      .bind(roleId, user.id, user.id)
      .run();

    await writeAuditLog(c.env.DB, {
      actorId: user.id,
      action: 'admin_bootstrap_super_admin_granted',
      targetType: 'user',
      targetId: user.id,
      metadata: { username: user.username, role: 'super_admin' },
      ipHash: c.get('ipHash'),
    });

    return c.json({
      bootstrapped: true,
      userId: user.id,
      username: user.username,
      role: 'super_admin',
    });
  }
);

// All subsequent routes require at least one active admin role verified against D1
adminRoutes.use('*', requireAuth, requireAdminRole(['global_moderator', 'finance_admin', 'ads_admin']));

// GET /api/v1/admin/dashboard (Aggregated KPIs: DAU/WAU/MAU, Retention D1/D7/D30, activity, ads, finance, quotas)
adminRoutes.get('/dashboard', async (c) => {
  const [
    dauRow,
    wauRow,
    mauRow,
    totalsRow,
    dailySignupsRow,
    dailyPostsRow,
    activeCreatorsRow,
    openReportsRow,
    adSummaryRow,
    geoActivityRes,
    retentionD1Row,
    retentionD7Row,
    retentionD30Row,
  ] = await Promise.all([
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT actor_hash) AS cnt FROM analytics_events WHERE created_at >= datetime('now', '-1 day')`
    ).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT actor_hash) AS cnt FROM analytics_events WHERE created_at >= datetime('now', '-7 days')`
    ).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(DISTINCT actor_hash) AS cnt FROM analytics_events WHERE created_at >= datetime('now', '-30 days')`
    ).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL) AS totalUsers,
         (SELECT COUNT(*) FROM communities WHERE deleted_at IS NULL) AS activeCommunities,
         (SELECT COUNT(*) FROM posts WHERE deleted_at IS NULL) AS totalPosts,
         (SELECT COUNT(*) FROM comments WHERE deleted_at IS NULL) AS totalComments,
         (SELECT COUNT(*) FROM reactions) AS totalReactions`
    ).first<Record<string, number>>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM users WHERE created_at >= datetime('now', '-1 day')`
    ).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM posts WHERE created_at >= datetime('now', '-1 day') AND deleted_at IS NULL`
    ).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT
         (SELECT COUNT(DISTINCT author_id) FROM posts WHERE created_at >= datetime('now', '-30 days') AND deleted_at IS NULL) AS postingUsers30d,
         (SELECT COUNT(DISTINCT author_id) FROM comments WHERE created_at >= datetime('now', '-30 days') AND deleted_at IS NULL) AS commentingUsers30d`
    ).first<{ postingUsers30d: number; commentingUsers30d: number }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM reports WHERE status IN ('open', 'in_review')`).first<{ cnt: number }>(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(impression_count), 0) AS impressions, COALESCE(SUM(click_count), 0) AS clicks,
              COUNT(CASE WHEN status = 'active' THEN 1 END) AS activeCampaigns
       FROM advertisements`
    ).first<{ impressions: number; clicks: number; activeCampaigns: number }>(),
    c.env.DB.prepare(
      `SELECT l.name AS location_name, l.type AS location_type, COUNT(p.id) AS post_count
       FROM posts p JOIN locations l ON l.id = COALESCE(p.barrio_id, p.municipality_id)
       WHERE p.deleted_at IS NULL AND p.created_at >= datetime('now', '-30 days')
       GROUP BY l.id
       HAVING COUNT(DISTINCT p.author_id) >= 1
       ORDER BY post_count DESC LIMIT 10`
    ).all(),
    // Retention D1/D7/D30 (aggregated cohort ratios)
    c.env.DB.prepare(
      `SELECT
         COUNT(*) AS cohort,
         SUM(CASE WHEN last_active_at >= datetime(created_at, '+1 day') THEN 1 ELSE 0 END) AS retained
       FROM users WHERE deleted_at IS NULL AND created_at <= datetime('now', '-1 day')`
    ).first<{ cohort: number; retained: number }>(),
    c.env.DB.prepare(
      `SELECT
         COUNT(*) AS cohort,
         SUM(CASE WHEN last_active_at >= datetime(created_at, '+7 days') THEN 1 ELSE 0 END) AS retained
       FROM users WHERE deleted_at IS NULL AND created_at <= datetime('now', '-7 days')`
    ).first<{ cohort: number; retained: number }>(),
    c.env.DB.prepare(
      `SELECT
         COUNT(*) AS cohort,
         SUM(CASE WHEN last_active_at >= datetime(created_at, '+30 days') THEN 1 ELSE 0 END) AS retained
       FROM users WHERE deleted_at IS NULL AND created_at <= datetime('now', '-30 days')`
    ).first<{ cohort: number; retained: number }>(),
  ]);

  const pct = (r?: { cohort: number; retained: number } | null) =>
    r && r.cohort > 0 ? Number(((r.retained / r.cohort) * 100).toFixed(1)) : 0;

  const quota = await getQuotaSnapshot(c.env);

  return c.json({
    privacyNote: 'Estadísticas agregadas sin vigilancia individual.',
    engagement: {
      dau: dauRow?.cnt ?? 0,
      wau: wauRow?.cnt ?? 0,
      mau: mauRow?.cnt ?? 0,
      retentionD1Percent: pct(retentionD1Row),
      retentionD7Percent: pct(retentionD7Row),
      retentionD30Percent: pct(retentionD30Row),
      dailySignups: dailySignupsRow?.cnt ?? 0,
      dailyPosts: dailyPostsRow?.cnt ?? 0,
      postingUsers30d: activeCreatorsRow?.postingUsers30d ?? 0,
      commentingUsers30d: activeCreatorsRow?.commentingUsers30d ?? 0,
    },
    totals: totalsRow ?? {},
    moderation: {
      openReports: openReportsRow?.cnt ?? 0,
    },
    advertising: adSummaryRow ?? { impressions: 0, clicks: 0, activeCampaigns: 0 },
    activityByLocation: geoActivityRes.results ?? [],
    quota,
  });
});

// GET /api/v1/admin/users (Minimal administrative table without unnecessary PII)
adminRoutes.get('/users', requireAdminRole(['super_admin', 'global_moderator']), async (c) => {
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || 50)));
  const res = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.status, u.created_at, u.last_active_at,
            lm.name AS municipality_name,
            (SELECT GROUP_CONCAT(ar.role) FROM admin_roles ar WHERE ar.user_id = u.id AND ar.revoked_at IS NULL) AS admin_roles
     FROM users u
     LEFT JOIN locations lm ON lm.id = u.municipality_id
     WHERE u.deleted_at IS NULL
     ORDER BY u.created_at DESC
     LIMIT ?`
  )
    .bind(limit)
    .all();

  return c.json({ users: res.results ?? [] });
});

// POST /api/v1/admin/roles (Super admin grants/revokes admin roles)
adminRoutes.post('/roles', requireAdminRole(['super_admin']), async (c) => {
  const admin = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      userId: z.string().min(1),
      role: z.enum(['super_admin', 'global_moderator', 'finance_admin', 'ads_admin']),
      action: z.enum(['grant', 'revoke']),
    })
    .safeParse(body);
  if (!parsed.success) throw badRequest('Datos de rol inválidos');

  const { userId, role, action } = parsed.data;
  const target = await c.env.DB.prepare(`SELECT id FROM users WHERE id = ? AND deleted_at IS NULL`)
    .bind(userId)
    .first();
  if (!target) throw notFound('Usuario no encontrado');

  if (action === 'grant') {
    await c.env.DB.prepare(
      `INSERT INTO admin_roles (id, user_id, role, granted_by, revoked_at)
       VALUES (?, ?, ?, ?, NULL)
       ON CONFLICT(user_id, role) DO UPDATE SET revoked_at = NULL, granted_by = excluded.granted_by, granted_at = datetime('now')`
    )
      .bind(generateId('adm'), userId, role as AdminRoleType, admin.id)
      .run();
  } else {
    if (userId === admin.id && role === 'super_admin') {
      throw badRequest('No puedes revocar tu propio rol de super_admin');
    }
    await c.env.DB.prepare(
      `UPDATE admin_roles SET revoked_at = datetime('now') WHERE user_id = ? AND role = ?`
    )
      .bind(userId, role)
      .run();
  }

  await writeAuditLog(c.env.DB, {
    actorId: admin.id,
    action: `admin_role_${action}`,
    targetType: 'user',
    targetId: userId,
    metadata: { role },
    ipHash: c.get('ipHash'),
  });

  return c.json({ success: true, userId, role, action });
});

// GET /api/v1/admin/audit-logs
adminRoutes.get('/audit-logs', requireAdminRole(['super_admin', 'global_moderator']), async (c) => {
  const limit = Math.min(200, Math.max(1, Number(c.req.query('limit') || 50)));
  const res = await c.env.DB.prepare(
    `SELECT a.id, a.actor_id, u.username AS actor_username, a.action, a.target_type, a.target_id, a.metadata_json, a.created_at
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_id
     ORDER BY a.created_at DESC
     LIMIT ?`
  )
    .bind(limit)
    .all();

  return c.json({ logs: res.results ?? [] });
});

// GET & PATCH /api/v1/admin/config
adminRoutes.get('/config', async (c) => {
  const res = await c.env.DB.prepare(`SELECT key, value_json, updated_at FROM platform_config`).all();
  return c.json({ config: res.results ?? [] });
});

adminRoutes.patch('/config', requireAdminRole(['super_admin']), async (c) => {
  const admin = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ key: z.string().min(2).max(60), value: z.unknown() }).safeParse(body);
  if (!parsed.success) throw badRequest('Configuración inválida');

  await c.env.DB.prepare(
    `INSERT INTO platform_config (key, value_json, updated_by, updated_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = datetime('now')`
  )
    .bind(parsed.data.key, JSON.stringify(parsed.data.value), admin.id)
    .run();

  await writeAuditLog(c.env.DB, {
    actorId: admin.id,
    action: 'platform_config_updated',
    targetType: 'config',
    targetId: parsed.data.key,
    metadata: { value: parsed.data.value },
    ipHash: c.get('ipHash'),
  });

  return c.json({ updated: true, key: parsed.data.key, value: parsed.data.value });
});

// GET /api/v1/admin/quota
adminRoutes.get('/quota', async (c) => {
  const snapshot = await getQuotaSnapshot(c.env);
  return c.json(snapshot);
});
