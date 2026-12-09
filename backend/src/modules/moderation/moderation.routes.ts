import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../../types';
import { badRequest, forbidden, notFound } from '../../shared/errors';
import { generateId } from '../../shared/crypto';
import { requireAdminRole, requireAuth } from '../../middleware/auth';
import { rateLimit } from '../../middleware/rateLimit';
import { getCommunityMembership } from '../communities/communities.routes';
import { dispatchNotification } from '../notifications/notifications.service';
import { writeAuditLog } from '../../shared/audit';

const REPORT_CATEGORIES = [
  'threat',
  'harassment',
  'extortion',
  'impersonation',
  'doxxing',
  'personal_data',
  'non_consensual_intimate',
  'violence',
  'defamation',
  'illegal',
  'spam',
  'community_rule',
  'other',
] as const;

const createReportSchema = z.object({
  targetType: z.enum(['post', 'comment', 'user', 'community']),
  targetId: z.string().min(1),
  category: z.enum(REPORT_CATEGORIES),
  details: z.string().max(1000).default(''),
});

const resolveReportSchema = z.object({
  actionType: z.enum([
    'dismiss',
    'warn',
    'hide_content',
    'remove_content',
    'mute_user',
    'community_ban',
    'suspend_user',
    'restore_content',
  ]),
  reason: z.string().min(4).max(500),
  durationHours: z.number().int().min(1).max(8760).optional(),
});

const appealSchema = z.object({
  moderationActionId: z.string().min(1),
  reason: z.string().min(10).max(1000),
});

const reviewAppealSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  resolutionNote: z.string().min(4).max(500),
});

const SEVERE_GLOBAL_CATEGORIES = new Set([
  'threat',
  'extortion',
  'doxxing',
  'personal_data',
  'non_consensual_intimate',
  'violence',
  'illegal',
]);

export const moderationRoutes = new Hono<AppBindings>();

// POST /api/v1/moderation/reports
moderationRoutes.post(
  '/reports',
  requireAuth,
  rateLimit({ keyPrefix: 'report', maxRequests: 15, windowMs: 300_000 }),
  async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = createReportSchema.safeParse(body);
    if (!parsed.success) throw badRequest('Reporte inválido', parsed.error.flatten());

    const d = parsed.data;
    let communityId: string | null = null;

    if (d.targetType === 'post') {
      const p = await c.env.DB.prepare(`SELECT community_id FROM posts WHERE id = ? AND deleted_at IS NULL`)
        .bind(d.targetId)
        .first<{ community_id: string | null }>();
      if (!p) throw notFound('Publicación no encontrada');
      communityId = p.community_id;
    } else if (d.targetType === 'comment') {
      const cm = await c.env.DB.prepare(
        `SELECT p.community_id FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = ? AND c.deleted_at IS NULL`
      )
        .bind(d.targetId)
        .first<{ community_id: string | null }>();
      if (!cm) throw notFound('Comentario no encontrado');
      communityId = cm.community_id;
    } else if (d.targetType === 'community') {
      communityId = d.targetId;
    }

    // Severe harm reports ALWAYS go to global moderation; community rule violations in a community go to community scope
    const scope =
      communityId && !SEVERE_GLOBAL_CATEGORIES.has(d.category) ? 'community' : 'global';

    const reportId = generateId('rep');
    await c.env.DB.prepare(
      `INSERT INTO reports (id, reporter_id, target_type, target_id, community_id, category, details, scope)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(reportId, user.id, d.targetType, d.targetId, communityId, d.category, d.details.trim(), scope)
      .run();

    return c.json({ reportId, scope, status: 'open' }, 201);
  }
);

// GET /api/v1/moderation/community/:communityId/queue
// CRITICAL PRIVACY RULE: Community moderators NEVER receive author_id for anonymous posts/comments!
moderationRoutes.get('/community/:communityId/queue', requireAuth, async (c) => {
  const communityId = c.req.param('communityId');
  const user = c.get('user')!;
  const mem = await getCommunityMembership(c.env.DB, communityId, user.id);
  const isGlobal = user.adminRoles.includes('super_admin') || user.adminRoles.includes('global_moderator');
  if (!isGlobal && (!mem || mem.status !== 'active' || (mem.role !== 'owner' && mem.role !== 'moderator'))) {
    throw forbidden('Solo moderadores de esta comunidad pueden ver la cola de reportes');
  }

  const res = await c.env.DB.prepare(
    `SELECT r.id, r.target_type, r.target_id, r.category, r.details, r.status, r.created_at,
            p.title AS post_title, p.content AS post_content, p.identity_mode AS post_identity_mode,
            p.anonymous_alias AS post_anon_alias,
            cm.content AS comment_content, cm.identity_mode AS comment_identity_mode,
            cm.anonymous_alias AS comment_anon_alias
     FROM reports r
     LEFT JOIN posts p ON r.target_type = 'post' AND p.id = r.target_id
     LEFT JOIN comments cm ON r.target_type = 'comment' AND cm.id = r.target_id
     WHERE r.community_id = ? AND r.status IN ('open', 'in_review')
     ORDER BY r.created_at DESC
     LIMIT 50`
  )
    .bind(communityId)
    .all();

  return c.json({
    scope: 'community',
    anonymityProtected: true,
    reports: res.results ?? [],
  });
});

// GET /api/v1/moderation/global/queue (Global moderators & super_admins)
moderationRoutes.get(
  '/global/queue',
  requireAuth,
  requireAdminRole(['global_moderator']),
  async (c) => {
    const status = c.req.query('status') || 'open';
    const res = await c.env.DB.prepare(
      `SELECT r.id, r.target_type, r.target_id, r.community_id, r.category, r.details,
              r.auto_risk_score, r.scope, r.status, r.created_at,
              p.title AS post_title, p.content AS post_content, p.identity_mode AS post_identity_mode,
              cm.content AS comment_content
       FROM reports r
       LEFT JOIN posts p ON r.target_type = 'post' AND p.id = r.target_id
       LEFT JOIN comments cm ON r.target_type = 'comment' AND cm.id = r.target_id
       WHERE r.status = ?
       ORDER BY r.auto_risk_score DESC, r.created_at DESC
       LIMIT 100`
    )
      .bind(status)
      .all();

    return c.json({ reports: res.results ?? [] });
  }
);

// POST /api/v1/moderation/reports/:reportId/resolve
moderationRoutes.post('/reports/:reportId/resolve', requireAuth, async (c) => {
  const reportId = c.req.param('reportId');
  const moderator = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = resolveReportSchema.safeParse(body);
  if (!parsed.success) throw badRequest('Acción de moderación inválida', parsed.error.flatten());

  const report = await c.env.DB.prepare(`SELECT * FROM reports WHERE id = ?`)
    .bind(reportId)
    .first<{
      id: string;
      target_type: string;
      target_id: string;
      community_id: string | null;
      scope: string;
    }>();
  if (!report) throw notFound('Reporte no encontrado');

  const isGlobal =
    moderator.adminRoles.includes('super_admin') || moderator.adminRoles.includes('global_moderator');
  let isCommunityMod = false;
  if (report.community_id) {
    const mem = await getCommunityMembership(c.env.DB, report.community_id, moderator.id);
    isCommunityMod =
      mem?.status === 'active' && (mem.role === 'owner' || mem.role === 'moderator');
  }

  if (!isGlobal && !isCommunityMod) {
    throw forbidden('No tienes permisos de moderación sobre este reporte');
  }

  const d = parsed.data;
  if (!isGlobal && (d.actionType === 'suspend_user' || d.actionType === 'mute_user')) {
    throw forbidden('Solo moderadores globales pueden suspender o silenciar cuentas en toda la plataforma');
  }

  // Resolve target owner internally in backend (never returned to community mod!)
  let affectedUserId: string | null = null;
  if (report.target_type === 'post') {
    const p = await c.env.DB.prepare(`SELECT author_id FROM posts WHERE id = ?`)
      .bind(report.target_id)
      .first<{ author_id: string }>();
    affectedUserId = p?.author_id ?? null;

    if (d.actionType === 'hide_content') {
      await c.env.DB.prepare(`UPDATE posts SET moderation_status = 'hidden' WHERE id = ?`)
        .bind(report.target_id)
        .run();
    } else if (d.actionType === 'remove_content') {
      await c.env.DB.prepare(`UPDATE posts SET moderation_status = 'removed', deleted_at = datetime('now') WHERE id = ?`)
        .bind(report.target_id)
        .run();
    } else if (d.actionType === 'restore_content') {
      await c.env.DB.prepare(`UPDATE posts SET moderation_status = 'active', deleted_at = NULL WHERE id = ?`)
        .bind(report.target_id)
        .run();
    }
  } else if (report.target_type === 'comment') {
    const cm = await c.env.DB.prepare(`SELECT author_id FROM comments WHERE id = ?`)
      .bind(report.target_id)
      .first<{ author_id: string }>();
    affectedUserId = cm?.author_id ?? null;

    if (d.actionType === 'hide_content') {
      await c.env.DB.prepare(`UPDATE comments SET moderation_status = 'hidden' WHERE id = ?`)
        .bind(report.target_id)
        .run();
    } else if (d.actionType === 'remove_content') {
      await c.env.DB.prepare(`UPDATE comments SET moderation_status = 'removed', deleted_at = datetime('now') WHERE id = ?`)
        .bind(report.target_id)
        .run();
    } else if (d.actionType === 'restore_content') {
      await c.env.DB.prepare(`UPDATE comments SET moderation_status = 'active', deleted_at = NULL WHERE id = ?`)
        .bind(report.target_id)
        .run();
    }
  } else if (report.target_type === 'user') {
    affectedUserId = report.target_id;
  }

  // Apply user-level sanctions internally without exposing anonymous identity to community mod
  if (affectedUserId) {
    if (d.actionType === 'community_ban' && report.community_id) {
      await c.env.DB.prepare(
        `INSERT INTO community_members (id, community_id, user_id, role, status)
         VALUES (?, ?, ?, 'member', 'banned')
         ON CONFLICT(community_id, user_id) DO UPDATE SET status = 'banned', updated_at = datetime('now')`
      )
        .bind(generateId('cm'), report.community_id, affectedUserId)
        .run();
    } else if (d.actionType === 'mute_user' && isGlobal) {
      await c.env.DB.prepare(`UPDATE users SET status = 'muted', updated_at = datetime('now') WHERE id = ?`)
        .bind(affectedUserId)
        .run();
    } else if (d.actionType === 'suspend_user' && isGlobal) {
      await c.env.DB.prepare(
        `UPDATE users SET status = 'suspended', suspended_until = datetime('now', '+${d.durationHours ?? 168} hours'), updated_at = datetime('now') WHERE id = ?`
      )
        .bind(affectedUserId)
        .run();
      await c.env.DB.prepare(`UPDATE sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`)
        .bind(affectedUserId)
        .run();
    }
  }

  const actionId = generateId('mod');
  const scopeUsed = isGlobal ? 'global' : 'community';
  await c.env.DB.prepare(
    `INSERT INTO moderation_actions
       (id, report_id, moderator_id, scope, community_id, target_type, target_id, action_type, reason, duration_hours)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      actionId,
      report.id,
      moderator.id,
      scopeUsed,
      report.community_id,
      report.target_type,
      report.target_id,
      d.actionType,
      d.reason.trim(),
      d.durationHours ?? null
    )
    .run();

  const nextReportStatus = d.actionType === 'dismiss' ? 'dismissed' : 'resolved';
  await c.env.DB.prepare(
    `UPDATE reports SET status = ?, resolved_at = datetime('now') WHERE id = ?`
  )
    .bind(nextReportStatus, report.id)
    .run();

  await writeAuditLog(c.env.DB, {
    actorId: moderator.id,
    action: `moderation_${d.actionType}`,
    targetType: report.target_type,
    targetId: report.target_id,
    metadata: { reportId: report.id, scope: scopeUsed, reason: d.reason },
    ipHash: c.get('ipHash'),
  });

  if (affectedUserId && d.actionType !== 'dismiss') {
    await dispatchNotification(c.env, {
      userId: affectedUserId,
      type: 'moderation',
      title: 'Actualización de moderación',
      body: `Se aplicó una acción (${d.actionType}) por: ${d.reason}. Puedes enviar una apelación desde Configuración.`,
      data: { moderationActionId: actionId },
    });
  }

  return c.json({ actionId, reportStatus: nextReportStatus });
});

// POST /api/v1/moderation/appeals (User appeals a moderation action)
moderationRoutes.post('/appeals', requireAuth, async (c) => {
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = appealSchema.safeParse(body);
  if (!parsed.success) throw badRequest('Apelación inválida', parsed.error.flatten());

  const action = await c.env.DB.prepare(`SELECT id FROM moderation_actions WHERE id = ?`)
    .bind(parsed.data.moderationActionId)
    .first();
  if (!action) throw notFound('Acción de moderación no encontrada');

  const appealId = generateId('apl');
  await c.env.DB.prepare(
    `INSERT INTO appeals (id, moderation_action_id, user_id, reason) VALUES (?, ?, ?, ?)`
  )
    .bind(appealId, parsed.data.moderationActionId, user.id, parsed.data.reason.trim())
    .run();

  return c.json({ appealId, status: 'pending' }, 201);
});

// GET /api/v1/moderation/appeals (Global moderators)
moderationRoutes.get(
  '/appeals',
  requireAuth,
  requireAdminRole(['global_moderator']),
  async (c) => {
    const res = await c.env.DB.prepare(
      `SELECT a.*, ma.action_type, ma.target_type, ma.target_id, ma.reason AS original_reason
       FROM appeals a
       JOIN moderation_actions ma ON ma.id = a.moderation_action_id
       ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.created_at DESC
       LIMIT 50`
    ).all();
    return c.json({ appeals: res.results ?? [] });
  }
);

// POST /api/v1/moderation/appeals/:id/review
moderationRoutes.post(
  '/appeals/:id/review',
  requireAuth,
  requireAdminRole(['global_moderator']),
  async (c) => {
    const appealId = c.req.param('id');
    const reviewer = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = reviewAppealSchema.safeParse(body);
    if (!parsed.success) throw badRequest('Datos de revisión inválidos');

    const appeal = await c.env.DB.prepare(
      `SELECT a.*, ma.target_type, ma.target_id, ma.action_type
       FROM appeals a JOIN moderation_actions ma ON ma.id = a.moderation_action_id
       WHERE a.id = ?`
    )
      .bind(appealId)
      .first<{
        id: string;
        user_id: string;
        target_type: string;
        target_id: string;
        action_type: string;
      }>();
    if (!appeal) throw notFound('Apelación no encontrada');

    await c.env.DB.prepare(
      `UPDATE appeals SET status = ?, reviewer_id = ?, resolution_note = ?, resolved_at = datetime('now') WHERE id = ?`
    )
      .bind(parsed.data.decision, reviewer.id, parsed.data.resolutionNote.trim(), appealId)
      .run();

    // If appeal approved, revert content/account sanction
    if (parsed.data.decision === 'approved') {
      if (appeal.target_type === 'post') {
        await c.env.DB.prepare(`UPDATE posts SET moderation_status = 'active', deleted_at = NULL WHERE id = ?`)
          .bind(appeal.target_id)
          .run();
      } else if (appeal.target_type === 'comment') {
        await c.env.DB.prepare(`UPDATE comments SET moderation_status = 'active', deleted_at = NULL WHERE id = ?`)
          .bind(appeal.target_id)
          .run();
      } else if (appeal.action_type === 'suspend_user' || appeal.action_type === 'mute_user') {
        await c.env.DB.prepare(`UPDATE users SET status = 'active', suspended_until = NULL WHERE id = ?`)
          .bind(appeal.user_id)
          .run();
      }
    }

    await writeAuditLog(c.env.DB, {
      actorId: reviewer.id,
      action: `appeal_${parsed.data.decision}`,
      targetType: 'appeal',
      targetId: appealId,
      metadata: { note: parsed.data.resolutionNote },
      ipHash: c.get('ipHash'),
    });

    return c.json({ appealId, status: parsed.data.decision });
  }
);

// POST /api/v1/moderation/investigate-anonymous (STRICTLY super_admin ONLY, mandatory justification & audit log)
moderationRoutes.post(
  '/investigate-anonymous',
  requireAuth,
  requireAdminRole(['super_admin']),
  async (c) => {
    const admin = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        reportId: z.string().min(1),
        legalJustification: z.string().min(20).max(500),
      })
      .safeParse(body);
    if (!parsed.success) {
      throw badRequest('Se requiere reportId y justificación legal/de daño grave (mínimo 20 caracteres)');
    }

    const report = await c.env.DB.prepare(`SELECT * FROM reports WHERE id = ?`)
      .bind(parsed.data.reportId)
      .first<{ id: string; target_type: string; target_id: string; category: string }>();
    if (!report) throw notFound('Reporte no encontrado');

    let authorId: string | null = null;
    if (report.target_type === 'post') {
      const p = await c.env.DB.prepare(`SELECT author_id FROM posts WHERE id = ?`)
        .bind(report.target_id)
        .first<{ author_id: string }>();
      authorId = p?.author_id ?? null;
    } else if (report.target_type === 'comment') {
      const cm = await c.env.DB.prepare(`SELECT author_id FROM comments WHERE id = ?`)
        .bind(report.target_id)
        .first<{ author_id: string }>();
      authorId = cm?.author_id ?? null;
    }

    await writeAuditLog(c.env.DB, {
      actorId: admin.id,
      action: 'ANONYMOUS_IDENTITY_INVESTIGATION',
      targetType: report.target_type,
      targetId: report.target_id,
      metadata: {
        reportId: report.id,
        category: report.category,
        justification: parsed.data.legalJustification,
      },
      ipHash: c.get('ipHash'),
    });

    const userRecord = authorId
      ? await c.env.DB.prepare(`SELECT id, username, status, created_at FROM users WHERE id = ?`)
          .bind(authorId)
          .first()
      : null;

    return c.json({
      audited: true,
      reportId: report.id,
      internalAccount: userRecord,
    });
  }
);
