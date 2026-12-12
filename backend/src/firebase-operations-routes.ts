import { randomUUID, createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { Firestore, Query } from 'firebase-admin/firestore';
import type { FirebaseUserRecord } from './firebase-app';
import { timingSafeEqual } from './shared/crypto';
import type { FirebaseNotificationDispatcher } from './firebase-notifications';

interface FirebaseOperationsVariables {
  user: FirebaseUserRecord | null;
  requestId: string;
  ipHash: string;
}

type OperationsContext = Context<{ Variables: FirebaseOperationsVariables }>;
export interface FirebaseOperationsSecretProviders {
  adminBootstrapSecret(): string;
  analyticsSalt(): string;
}

const REPORT_CATEGORIES = [
  'threat', 'harassment', 'extortion', 'impersonation', 'doxxing', 'personal_data',
  'non_consensual_intimate', 'violence', 'defamation', 'illegal', 'spam', 'community_rule', 'other',
] as const;
const SEVERE_GLOBAL_CATEGORIES = new Set([
  'threat', 'extortion', 'doxxing', 'personal_data', 'non_consensual_intimate', 'violence', 'illegal',
]);
const createReportSchema = z.object({
  targetType: z.enum(['post', 'comment', 'user', 'community']),
  targetId: z.string().min(1),
  category: z.enum(REPORT_CATEGORIES),
  details: z.string().max(1000).default(''),
});
const resolveReportSchema = z.object({
  actionType: z.enum([
    'dismiss', 'warn', 'hide_content', 'remove_content', 'mute_user', 'community_ban', 'suspend_user',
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
const createEntrySchema = z.object({
  entryType: z.enum(['income', 'expense']),
  stage: z.enum(['estimated', 'invoiced', 'collected', 'accrued', 'paid']),
  category: z.enum([
    'ad_revenue', 'sponsorship', 'infrastructure', 'services', 'maintenance',
    'labor_development', 'reserves', 'other',
  ]),
  amountCop: z.number().int().min(0),
  description: z.string().min(3).max(300),
  advertiserId: z.string().nullable().optional(),
  referenceMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Formato YYYY-MM'),
});
const createAdvertiserSchema = z.object({
  businessName: z.string().min(2).max(100),
  category: z.enum(['restaurant', 'cafe', 'bar', 'gym', 'store', 'commerce', 'events', 'other']),
  description: z.string().max(400).default(''),
  logoUrl: z.string().url().max(500).nullable().optional(),
  contactEmail: z.string().email().nullable().optional(),
  contactPhone: z.string().max(30).nullable().optional(),
  websiteUrl: z.string().url().max(500).nullable().optional(),
  municipalityId: z.string().nullable().optional(),
  barrioId: z.string().nullable().optional(),
});
const createAdSchema = z.object({
  advertiserId: z.string().min(1),
  title: z.string().min(4).max(90),
  body: z.string().min(8).max(280),
  imageUrl: z.string().url().max(500).nullable().optional(),
  ctaLabel: z.string().min(2).max(30).default('Ver más'),
  targetUrl: z.string().url().max(500),
  targetMunicipalityId: z.string().nullable().optional(),
  targetBarrioId: z.string().nullable().optional(),
  targetUniversityId: z.string().nullable().optional(),
  targetTags: z.array(z.string().max(30)).max(8).default([]),
  frequencyCapPerUserDay: z.number().int().min(1).max(6).default(3),
  startsAt: z.string().nullable().optional(),
  endsAt: z.string().nullable().optional(),
});

const now = () => new Date().toISOString();
const id = (prefix: string) => `${prefix}_${randomUUID().replaceAll('-', '')}`;
type FirestoreRecord = Record<string, unknown> & { id: string };
const docData = (doc: FirebaseFirestore.DocumentSnapshot): FirestoreRecord =>
  ({ ...(doc.data() || {}), id: doc.id }) as FirestoreRecord;
const intQuery = (value: string | undefined, fallback: number, max: number) => {
  const parsed = Number(value || fallback);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(1, Math.floor(parsed))) : fallback;
};
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function failure(c: OperationsContext, status: 400 | 401 | 403 | 404 | 409 | 429, code: string, message: string, details?: unknown) {
  return c.json({ error: { code, message, ...(details ? { details } : {}) } }, status);
}

function authenticated(c: OperationsContext): FirebaseUserRecord | null {
  return c.get('user');
}

function hasRole(user: FirebaseUserRecord, roles: string[]) {
  return user.adminRoles.includes('super_admin') || roles.some((role) => user.adminRoles.includes(role));
}

function requireUser(c: OperationsContext) {
  const user = authenticated(c);
  if (!user) return failure(c, 401, 'UNAUTHORIZED', 'Autenticación requerida');
  if (user.status === 'suspended') {
    return failure(c, 403, 'FORBIDDEN', 'Tu cuenta se encuentra suspendida temporalmente. Puedes enviar una apelación.');
  }
  if (user.status === 'deleted') return failure(c, 401, 'UNAUTHORIZED', 'Cuenta eliminada');
  return user;
}

function requireRoles(c: OperationsContext, roles: string[]) {
  const user = requireUser(c);
  if (user instanceof Response) return user;
  return hasRole(user, roles) ? user : failure(c, 403, 'FORBIDDEN', 'No tienes permisos para esta operación');
}

async function requestBody(c: OperationsContext): Promise<unknown> {
  return c.req.json().catch(() => null);
}

function validBody<S extends z.ZodTypeAny>(
  c: OperationsContext,
  schema: S,
  body: unknown,
  message: string
): z.output<S> | Response {
  const result = schema.safeParse(body);
  return result.success
    ? result.data
    : failure(c, 400, 'BAD_REQUEST', message, result.error.flatten());
}

async function writeAudit(
  firestore: Firestore,
  c: OperationsContext,
  params: {
    actorId: string | null;
    action: string;
    targetType: string;
    targetId?: string | null;
    metadata?: Record<string, unknown>;
  },
  batch?: FirebaseFirestore.WriteBatch
) {
  const ref = firestore.collection('audit_logs').doc(id('aud'));
  const data = {
    actor_id: params.actorId,
    action: params.action,
    target_type: params.targetType,
    target_id: params.targetId ?? null,
    metadata_json: JSON.stringify(params.metadata ?? {}),
    ip_hash: c.get('ipHash') || null,
    request_id: c.get('requestId') || null,
    created_at: now(),
  };
  if (batch) batch.create(ref, data);
  else await ref.create(data);
}

async function allowRate(
  firestore: Firestore,
  c: OperationsContext,
  key: string,
  max: number,
  windowMs: number,
  uid?: string
) {
  const identity = uid || authenticated(c)?.id || c.get('ipHash') || c.get('requestId') || 'anonymous';
  const ref = firestore.collection('route_rate_limits').doc(sha256(`${key}:${identity}`));
  const timestamp = Date.now();
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const start = Number(snapshot.get('window_started_at') || 0);
    const count = timestamp - start >= windowMs ? 0 : Number(snapshot.get('count') || 0);
    if (count >= max) return false;
    transaction.set(ref, {
      window_started_at: count === 0 ? timestamp : start,
      count: count + 1,
      expires_at: timestamp + windowMs,
    });
    return true;
  });
}

async function communityMembership(firestore: Firestore, communityId: string, uid: string) {
  const matches = await firestore.collection('community_members')
    .where('community_id', '==', communityId).limit(500).get();
  return matches.docs.find((document) => document.get('user_id') === uid)?.data() ?? null;
}

function isGlobalModerator(user: FirebaseUserRecord) {
  return hasRole(user, ['super_admin', 'global_moderator']);
}

function isAdAdmin(user: FirebaseUserRecord) {
  return hasRole(user, ['super_admin', 'ads_admin']);
}

function isAdmin(user: FirebaseUserRecord) {
  return user.adminRoles.length > 0;
}

function snapshotRecords(snapshot: FirebaseFirestore.QuerySnapshot) {
  return snapshot.docs.map(docData);
}

const QUOTA_LIMITS = {
  worker_requests_daily: 100_000,
  d1_writes_daily: 100_000,
  r2_class_a_monthly: 1_000_000,
  r2_storage_bytes_monthly: 10 * 1024 * 1024 * 1024,
} as const;

function quotaPeriod(metric: keyof typeof QUOTA_LIMITS) {
  const date = new Date();
  const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  return metric.endsWith('_monthly') ? month : `${month}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

async function quotaSnapshot(firestore: Firestore) {
  const metrics = await Promise.all(Object.entries(QUOTA_LIMITS).map(async ([metric, limit]) => {
    const period = quotaPeriod(metric as keyof typeof QUOTA_LIMITS);
    const snapshot = await firestore.collection('quota_usage').doc(`${metric}_${period}`).get();
    const used = Number(snapshot.get('used_value') || 0);
    const ratio = limit > 0 ? used / limit : 0;
    return {
      metric, period, used, limit, percent: Number((ratio * 100).toFixed(2)),
      status: ratio >= 0.95 ? 'blocked' : ratio >= 0.85 ? 'degraded' : ratio >= 0.7 ? 'warning' : 'ok',
      updatedAt: snapshot.get('updated_at') ?? null,
    };
  }));
  return {
    disclaimer: 'Estimación operativa interna del servicio. No reemplaza los medidores oficiales del proveedor de nube.',
    metrics,
  };
}

async function listByQuery(query: Query, max = 500) {
  const snapshot = await query.limit(max).get();
  return snapshotRecords(snapshot);
}

export function createFirebaseOperationsRoutes(
  firestore: Firestore,
  notificationService: FirebaseNotificationDispatcher,
  secrets: FirebaseOperationsSecretProviders
) {
  const routes = new Hono<{ Variables: FirebaseOperationsVariables }>();
  const reports = firestore.collection('reports');
  const actions = firestore.collection('moderation_actions');
  const appeals = firestore.collection('appeals');

  routes.post('/moderation/reports', async (c) => {
    const user = requireUser(c);
    if (user instanceof Response) return user;
    if (!(await allowRate(firestore, c, 'report', 15, 300_000, user.id))) {
      return failure(c, 429, 'RATE_LIMITED', 'Demasiados reportes; inténtalo más tarde');
    }
    const parsed = validBody(c, createReportSchema, await requestBody(c), 'Reporte inválido');
    if (parsed instanceof Response) return parsed;
    let communityId: string | null = null;
    if (parsed.targetType === 'post' || parsed.targetType === 'comment') {
      const target = await firestore.collection(parsed.targetType === 'post' ? 'posts' : 'comments')
        .doc(parsed.targetId).get();
      if (!target.exists || target.get('deleted_at')) {
        return failure(c, 404, 'NOT_FOUND', parsed.targetType === 'post' ? 'Publicación no encontrada' : 'Comentario no encontrado');
      }
      if (parsed.targetType === 'post') communityId = target.get('community_id') || null;
      else {
        const postId = target.get('post_id');
        if (typeof postId === 'string') {
          const post = await firestore.collection('posts').doc(postId).get();
          communityId = post.exists ? post.get('community_id') || null : null;
        }
      }
    } else if (parsed.targetType === 'community') {
      const target = await firestore.collection('communities').doc(parsed.targetId).get();
      if (!target.exists) return failure(c, 404, 'NOT_FOUND', 'Comunidad no encontrada');
      communityId = parsed.targetId;
    } else if (!(await firestore.collection('users').doc(parsed.targetId).get()).exists) {
      return failure(c, 404, 'NOT_FOUND', 'Usuario no encontrado');
    }

    const scope = communityId && !SEVERE_GLOBAL_CATEGORIES.has(parsed.category) ? 'community' : 'global';
    const reportId = id('rep');
    await reports.doc(reportId).create({
      reporter_id: user.id,
      target_type: parsed.targetType,
      target_id: parsed.targetId,
      community_id: communityId,
      category: parsed.category,
      details: parsed.details.trim(),
      scope,
      status: 'open',
      auto_risk_score: 0,
      created_at: now(),
      resolved_at: null,
    });
    return c.json({ reportId, scope, status: 'open' }, 201);
  });

  routes.get('/moderation/community/:communityId/queue', async (c) => {
    const user = requireUser(c);
    if (user instanceof Response) return user;
    const communityId = c.req.param('communityId');
    const membership = await communityMembership(firestore, communityId, user.id);
    const communityModerator = membership?.status === 'active' &&
      ['owner', 'moderator'].includes(String(membership.role));
    if (!isGlobalModerator(user) && !communityModerator) {
      return failure(c, 403, 'FORBIDDEN', 'Solo moderadores de esta comunidad pueden ver la cola de reportes');
    }
    const snapshot = await reports.where('community_id', '==', communityId).limit(200).get();
    const pending = snapshot.docs
      .filter((doc) => ['open', 'in_review'].includes(String(doc.get('status'))))
      .sort((a, b) => String(b.get('created_at') || '').localeCompare(String(a.get('created_at') || '')))
      .slice(0, 50);
    const result = [];
    for (const doc of pending) {
      const report = doc.data();
      const post = report.target_type === 'post' ? await firestore.collection('posts').doc(report.target_id).get() : null;
      const comment = report.target_type === 'comment' ? await firestore.collection('comments').doc(report.target_id).get() : null;
      const postId = report.target_type === 'comment' ? comment?.get('post_id') : null;
      const parentPost = typeof postId === 'string' ? await firestore.collection('posts').doc(postId).get() : null;
      result.push({
        id: doc.id,
        target_type: report.target_type,
        target_id: report.target_id,
        category: report.category,
        details: report.details,
        status: report.status,
        created_at: report.created_at,
        post_title: post?.get('title') ?? parentPost?.get('title') ?? null,
        post_content: post?.get('content') ?? parentPost?.get('content') ?? null,
        post_identity_mode: post?.get('identity_mode') ?? parentPost?.get('identity_mode') ?? null,
        post_anon_alias: post?.get('anonymous_alias') ?? parentPost?.get('anonymous_alias') ?? null,
        comment_content: comment?.get('content') ?? null,
        comment_identity_mode: comment?.get('identity_mode') ?? null,
        comment_anon_alias: comment?.get('anonymous_alias') ?? null,
      });
    }
    return c.json({ scope: 'community', anonymityProtected: true, reports: result });
  });

  routes.get('/moderation/global/queue', async (c) => {
    const user = requireRoles(c, ['global_moderator']);
    if (user instanceof Response) return user;
    const status = c.req.query('status') || 'open';
    const snapshot = await reports.where('status', '==', status).limit(200).get();
    const rows = snapshot.docs.sort((a, b) =>
      Number(b.get('auto_risk_score') || 0) - Number(a.get('auto_risk_score') || 0) ||
      String(b.get('created_at') || '').localeCompare(String(a.get('created_at') || ''))
    ).slice(0, 100);
    const result = [];
    for (const doc of rows) {
      const report = doc.data();
      const post = report.target_type === 'post' ? await firestore.collection('posts').doc(report.target_id).get() : null;
      const comment = report.target_type === 'comment' ? await firestore.collection('comments').doc(report.target_id).get() : null;
      result.push({
        id: doc.id, target_type: report.target_type, target_id: report.target_id,
        community_id: report.community_id ?? null, category: report.category, details: report.details,
        auto_risk_score: report.auto_risk_score ?? 0, scope: report.scope, status: report.status,
        created_at: report.created_at, post_title: post?.get('title') ?? null,
        post_content: post?.get('content') ?? null, post_identity_mode: post?.get('identity_mode') ?? null,
        comment_content: comment?.get('content') ?? null,
      });
    }
    return c.json({ reports: result });
  });

  routes.post('/moderation/reports/:reportId/resolve', async (c) => {
    const moderator = requireUser(c);
    if (moderator instanceof Response) return moderator;
    const parsed = validBody(c, resolveReportSchema, await requestBody(c), 'Acción de moderación inválida');
    if (parsed instanceof Response) return parsed;
    const reportRef = reports.doc(c.req.param('reportId'));
    const reportSnapshot = await reportRef.get();
    if (!reportSnapshot.exists) return failure(c, 404, 'NOT_FOUND', 'Reporte no encontrado');
    const report = reportSnapshot.data()!;
    const global = isGlobalModerator(moderator);
    let communityModerator = false;
    if (report.community_id) {
      const membership = await communityMembership(firestore, String(report.community_id), moderator.id);
      communityModerator = membership?.status === 'active' &&
        ['owner', 'moderator'].includes(String(membership.role));
    }
    if (!global && !communityModerator) return failure(c, 403, 'FORBIDDEN', 'No tienes permisos de moderación sobre este reporte');
    if (!global && ['suspend_user', 'mute_user'].includes(parsed.actionType)) {
      return failure(c, 403, 'FORBIDDEN', 'Solo moderadores globales pueden suspender o silenciar cuentas en toda la plataforma');
    }

    const targetType = String(report.target_type);
    const targetId = String(report.target_id);
    const targetCollection = targetType === 'post' ? 'posts' : targetType === 'comment' ? 'comments' : null;
    const targetRef = targetCollection ? firestore.collection(targetCollection).doc(targetId) : null;
    const actionId = id('mod');
    const actionRef = actions.doc(actionId);
    const userRef = targetType === 'user' ? firestore.collection('users').doc(targetId) : null;
    const communityId = report.community_id ? String(report.community_id) : null;
    const communityMemberQuery = parsed.actionType === 'community_ban' && communityId
      ? firestore.collection('community_members').where('community_id', '==', communityId).where('user_id', '==', targetId)
      : null;
    const affectedUserId = await firestore.runTransaction(async (transaction) => {
      const freshReport = await transaction.get(reportRef);
      if (!freshReport.exists) throw new Error('REPORT_NOT_FOUND');
      const targetSnapshot = targetRef ? await transaction.get(targetRef) : null;
      let affectedUserId: string | null = targetType === 'user' ? targetId : null;
      if (targetSnapshot) affectedUserId = targetSnapshot.get('author_id') || null;
      const targetUserRef = affectedUserId ? firestore.collection('users').doc(affectedUserId) : null;
      const targetUser = targetUserRef ? await transaction.get(targetUserRef) : null;
      const members = communityMemberQuery ? await transaction.get(communityMemberQuery) : null;
      const sessions = parsed.actionType === 'suspend_user' && affectedUserId
        ? await transaction.get(firestore.collection('sessions').where('user_id', '==', affectedUserId).limit(500))
        : null;
      const timestamp = now();
      if (targetRef && targetSnapshot?.exists && ['hide_content', 'remove_content', 'restore_content'].includes(parsed.actionType)) {
        const moderationStatus = parsed.actionType === 'hide_content' ? 'hidden' :
          parsed.actionType === 'remove_content' ? 'removed' : 'active';
        transaction.update(targetRef, {
          moderation_status: moderationStatus,
          ...(parsed.actionType === 'remove_content' ? { deleted_at: timestamp } :
            parsed.actionType === 'restore_content' ? { deleted_at: null } : {}),
          updated_at: timestamp,
        });
      }
      if (affectedUserId && targetUserRef && targetUser?.exists) {
        if (parsed.actionType === 'mute_user') transaction.update(targetUserRef, { status: 'muted', updatedAt: timestamp, updated_at: timestamp });
        if (parsed.actionType === 'suspend_user') {
          const hours = parsed.durationHours ?? 168;
          transaction.update(targetUserRef, {
            status: 'suspended',
            suspended_until: new Date(Date.now() + hours * 3_600_000).toISOString(),
            updatedAt: timestamp,
            updated_at: timestamp,
          });
        }
      }
      if (parsed.actionType === 'community_ban' && communityId) {
        const match = members?.docs[0];
        const memberRef = match?.ref ?? firestore.collection('community_members').doc(id('cm'));
        transaction.set(memberRef, {
          community_id: communityId, user_id: targetId, role: 'member', status: 'banned',
          updated_at: timestamp, ...(match ? {} : { created_at: timestamp }),
        }, { merge: true });
      }
      if (sessions) for (const session of sessions.docs) transaction.update(session.ref, { revoked_at: timestamp });
      transaction.create(actionRef, {
        report_id: reportRef.id, moderator_id: moderator.id, scope: global ? 'global' : 'community',
        community_id: communityId, target_type: targetType, target_id: targetId, action_type: parsed.actionType,
        reason: parsed.reason.trim(), duration_hours: parsed.durationHours ?? null,
        affected_user_id: affectedUserId, created_at: timestamp,
      });
      transaction.update(reportRef, {
        status: parsed.actionType === 'dismiss' ? 'dismissed' : 'resolved',
        resolved_at: timestamp,
      });
      const auditRef = firestore.collection('audit_logs').doc(id('aud'));
      transaction.create(auditRef, {
        actor_id: moderator.id, action: `moderation_${parsed.actionType}`, target_type: targetType,
        target_id: targetId,
        metadata_json: JSON.stringify({ reportId: reportRef.id, scope: global ? 'global' : 'community', reason: parsed.reason }),
        ip_hash: c.get('ipHash') || null, request_id: c.get('requestId') || null, created_at: timestamp,
      });
      return affectedUserId;
    });
    if (affectedUserId && parsed.actionType !== 'dismiss') {
      await notificationService.dispatch({
        userId: affectedUserId,
        type: 'moderation',
        title: 'Actualización de moderación',
        body: `Se aplicó una acción (${parsed.actionType}) por: ${parsed.reason}. Puedes enviar una apelación desde Configuración.`,
        data: { moderationActionId: actionId },
      });
    }
    const reportStatus = parsed.actionType === 'dismiss' ? 'dismissed' : 'resolved';
    return c.json({ actionId, reportStatus });
  });

  routes.post('/moderation/appeals', async (c) => {
    const user = requireUser(c);
    if (user instanceof Response) return user;
    const parsed = validBody(c, appealSchema, await requestBody(c), 'Apelación inválida');
    if (parsed instanceof Response) return parsed;
    const actionRef = actions.doc(parsed.moderationActionId);
    const action = await actionRef.get();
    if (!action.exists) return failure(c, 404, 'NOT_FOUND', 'Acción de moderación no encontrada');
    const data = action.data()!;
    let ownerId: string | null = data.target_type === 'user' ? String(data.target_id) : null;
    if (data.target_type === 'post' || data.target_type === 'comment') {
      const target = await firestore.collection(data.target_type === 'post' ? 'posts' : 'comments').doc(data.target_id).get();
      ownerId = target.exists ? target.get('author_id') || null : null;
    }
    if (ownerId !== user.id && data.affected_user_id !== user.id) {
      return failure(c, 403, 'FORBIDDEN', 'Solo la persona afectada puede apelar esta acción');
    }
    const appealId = id('apl');
    const appealRef = appeals.doc(appealId);
    try {
      await firestore.runTransaction(async (transaction) => {
        const existing = await transaction.get(
          appeals.where('moderation_action_id', '==', parsed.moderationActionId).limit(500)
        );
        if (existing.docs.some((doc) => doc.get('user_id') === user.id && doc.get('status') === 'pending')) {
          throw new Error('PENDING_APPEAL_EXISTS');
        }
        transaction.create(appealRef, {
          moderation_action_id: parsed.moderationActionId, user_id: user.id,
          reason: parsed.reason.trim(), status: 'pending', created_at: now(),
        });
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'PENDING_APPEAL_EXISTS') {
        return failure(c, 409, 'CONFLICT', 'Ya existe una apelación pendiente para esta acción');
      }
      throw error;
    }
    return c.json({ appealId, status: 'pending' }, 201);
  });

  routes.get('/moderation/appeals', async (c) => {
    const user = requireRoles(c, ['global_moderator']);
    if (user instanceof Response) return user;
    const snapshot = await appeals.limit(200).get();
    const pending = snapshot.docs.sort((a, b) =>
      (a.get('status') === 'pending' ? 0 : 1) - (b.get('status') === 'pending' ? 0 : 1) ||
      String(b.get('created_at') || '').localeCompare(String(a.get('created_at') || ''))
    ).slice(0, 50);
    const result = [];
    for (const appeal of pending) {
      const action = await actions.doc(String(appeal.get('moderation_action_id'))).get();
      if (!action.exists) continue;
      const actionData = action.data()!;
      result.push({
        ...docData(appeal), action_type: actionData.action_type, target_type: actionData.target_type,
        target_id: actionData.target_id, original_reason: actionData.reason,
      });
    }
    return c.json({ appeals: result });
  });

  routes.post('/moderation/appeals/:id/review', async (c) => {
    const reviewer = requireRoles(c, ['global_moderator']);
    if (reviewer instanceof Response) return reviewer;
    const parsed = validBody(c, reviewAppealSchema, await requestBody(c), 'Datos de revisión inválidos');
    if (parsed instanceof Response) return parsed;
    const appealRef = appeals.doc(c.req.param('id'));
    const appealSnapshot = await appealRef.get();
    if (!appealSnapshot.exists) return failure(c, 404, 'NOT_FOUND', 'Apelación no encontrada');
    const appeal = appealSnapshot.data()!;
    const actionRef = actions.doc(String(appeal.moderation_action_id));
    const actionSnapshot = await actionRef.get();
    if (!actionSnapshot.exists) return failure(c, 404, 'NOT_FOUND', 'Acción de moderación no encontrada');
    const action = actionSnapshot.data()!;
    const targetCollection = action.target_type === 'post' ? 'posts' : action.target_type === 'comment' ? 'comments' : null;
    const targetRef = targetCollection ? firestore.collection(targetCollection).doc(String(action.target_id)) : null;
    const userRef = firestore.collection('users').doc(String(appeal.user_id));
    await firestore.runTransaction(async (transaction) => {
      const freshAppeal = await transaction.get(appealRef);
      if (!freshAppeal.exists || freshAppeal.get('status') !== 'pending') throw new Error('APPEAL_ALREADY_REVIEWED');
      const target = targetRef ? await transaction.get(targetRef) : null;
      const affectedUser = await transaction.get(userRef);
      const memberQuery = parsed.decision === 'approved' && action.action_type === 'community_ban' && action.community_id
        ? await transaction.get(firestore.collection('community_members')
          .where('community_id', '==', action.community_id).limit(500))
        : null;
      const timestamp = now();
      transaction.update(appealRef, {
        status: parsed.decision, reviewer_id: reviewer.id,
        resolution_note: parsed.resolutionNote.trim(), resolved_at: timestamp,
      });
      if (parsed.decision === 'approved') {
        if (targetRef && target?.exists) transaction.update(targetRef, { moderation_status: 'active', deleted_at: null, updated_at: timestamp });
        if (['suspend_user', 'mute_user'].includes(String(action.action_type)) && affectedUser.exists) {
          transaction.update(userRef, { status: 'active', suspended_until: null, updatedAt: timestamp, updated_at: timestamp });
        }
        if (memberQuery) {
          const member = memberQuery.docs.find((doc) => doc.get('user_id') === appeal.user_id);
          if (member) transaction.update(member.ref, { status: 'active', updated_at: timestamp });
        }
      }
      const auditRef = firestore.collection('audit_logs').doc(id('aud'));
      transaction.create(auditRef, {
        actor_id: reviewer.id, action: `appeal_${parsed.decision}`, target_type: 'appeal', target_id: appealRef.id,
        metadata_json: JSON.stringify({ note: parsed.resolutionNote }),
        ip_hash: c.get('ipHash') || null, request_id: c.get('requestId') || null, created_at: timestamp,
      });
    });
    return c.json({ appealId: appealRef.id, status: parsed.decision });
  });

  routes.post('/moderation/investigate-anonymous', async (c) => {
    const admin = requireRoles(c, ['super_admin']);
    if (admin instanceof Response) return admin;
    const schema = z.object({ reportId: z.string().min(1), legalJustification: z.string().min(20).max(500) });
    const parsed = validBody(c, schema, await requestBody(c), 'Se requiere reportId y justificación legal/de daño grave (mínimo 20 caracteres)');
    if (parsed instanceof Response) return parsed;
    const report = await reports.doc(parsed.reportId).get();
    if (!report.exists) return failure(c, 404, 'NOT_FOUND', 'Reporte no encontrado');
    const data = report.data()!;
    let authorId: string | null = null;
    if (data.target_type === 'post' || data.target_type === 'comment') {
      const target = await firestore.collection(data.target_type === 'post' ? 'posts' : 'comments').doc(data.target_id).get();
      authorId = target.exists ? target.get('author_id') || null : null;
    }
    await writeAudit(firestore, c, {
      actorId: admin.id, action: 'ANONYMOUS_IDENTITY_INVESTIGATION',
      targetType: String(data.target_type), targetId: String(data.target_id),
      metadata: { reportId: report.id, category: data.category, justification: parsed.legalJustification },
    });
    const user = authorId ? await firestore.collection('users').doc(authorId).get() : null;
    const internalAccount = user?.exists ? {
      id: user.id, username: user.get('username'), status: user.get('status'), created_at: user.get('createdAt'),
    } : null;
    return c.json({ audited: true, reportId: report.id, internalAccount });
  });

  routes.post('/admin/bootstrap', async (c) => {
    const user = requireUser(c);
    if (user instanceof Response) return user;
    if (!(await allowRate(firestore, c, 'admin_bootstrap', 5, 300_000, user.id))) {
      return failure(c, 429, 'RATE_LIMITED', 'Demasiados intentos de bootstrap');
    }
    const parsed = validBody(c, z.object({ bootstrapSecret: z.string().min(8) }), await requestBody(c), 'Se requiere bootstrapSecret válido');
    if (parsed instanceof Response) return parsed;
    const expectedSecret = secrets.adminBootstrapSecret();
    if (!expectedSecret || expectedSecret.length < 8) {
      return failure(c, 403, 'FORBIDDEN', 'El secreto de bootstrap administrativo no está configurado en el servidor');
    }
    const expectedUsername = (process.env.ADMIN_BOOTSTRAP_USERNAME || 'miguelitodiaz169').toLowerCase();
    if (user.username.toLowerCase() !== expectedUsername) {
      await writeAudit(firestore, c, {
        actorId: user.id, action: 'admin_bootstrap_rejected_wrong_user', targetType: 'admin_role',
        metadata: { attemptedUsername: user.username },
      });
      return failure(c, 403, 'FORBIDDEN', 'Esta cuenta no está autorizada para el bootstrap administrativo inicial');
    }
    if (!timingSafeEqual(parsed.bootstrapSecret, expectedSecret)) {
      await writeAudit(firestore, c, {
        actorId: user.id, action: 'admin_bootstrap_rejected_bad_secret', targetType: 'admin_role',
      });
      return failure(c, 403, 'FORBIDDEN', 'Secreto de bootstrap incorrecto');
    }
    const userRef = firestore.collection('users').doc(user.uid);
    const roleRef = firestore.collection('admin_roles').doc(`${user.uid}_super_admin`);
    const bootstrapRef = firestore.collection('platform_config').doc('admin_bootstrap');
    await firestore.runTransaction(async (transaction) => {
      const bootstrap = await transaction.get(bootstrapRef);
      const currentUser = await transaction.get(userRef);
      const activeRoles = await transaction.get(
        firestore.collection('admin_roles').where('role', '==', 'super_admin').limit(500)
      );
      const usersWithSuperAdmin = await transaction.get(
        firestore.collection('users').where('adminRoles', 'array-contains', 'super_admin').limit(1)
      );
      if (bootstrap.exists || activeRoles.docs.some((role) => role.get('revoked_at') == null) ||
          !usersWithSuperAdmin.empty ||
          (currentUser.exists && (currentUser.get('adminRoles') || []).includes('super_admin'))) {
        throw new Error('BOOTSTRAP_ALREADY_USED');
      }
      if (!currentUser.exists) throw new Error('USER_NOT_FOUND');
      const roles = [...new Set([...(currentUser.get('adminRoles') || []), 'super_admin'])];
      transaction.update(userRef, { adminRoles: roles, updatedAt: now() });
      transaction.create(roleRef, { user_id: user.id, role: 'super_admin', granted_by: user.id, granted_at: now(), revoked_at: null });
      transaction.create(bootstrapRef, { completed_at: now(), user_id: user.id });
      const auditRef = firestore.collection('audit_logs').doc(id('aud'));
      transaction.create(auditRef, {
        actor_id: user.id, action: 'admin_bootstrap_super_admin_granted', target_type: 'user', target_id: user.id,
        metadata_json: JSON.stringify({ username: user.username, role: 'super_admin' }),
        ip_hash: c.get('ipHash') || null, request_id: c.get('requestId') || null, created_at: now(),
      });
    }).catch(async (error: unknown) => {
      if (error instanceof Error && error.message === 'BOOTSTRAP_ALREADY_USED') return;
      throw error;
    });
    const bootstrapAfter = await bootstrapRef.get();
    if (!bootstrapAfter.exists || bootstrapAfter.get('user_id') !== user.id) {
      return failure(c, 409, 'CONFLICT', 'El bootstrap inicial ya fue ejecutado. Asigna nuevos roles desde el panel administrativo.');
    }
    return c.json({ bootstrapped: true, userId: user.id, username: user.username, role: 'super_admin' });
  });

  routes.get('/admin/dashboard', async (c) => {
    const admin = requireRoles(c, ['global_moderator', 'finance_admin', 'ads_admin']);
    if (admin instanceof Response) return admin;
    const collections = ['analytics_events', 'users', 'communities', 'posts', 'comments', 'reactions', 'reports', 'advertisements'];
    const snapshots = await Promise.all(collections.map((name) => firestore.collection(name).limit(1000).get()));
      const events = snapshotRecords(snapshots[0]!);
      const users = snapshotRecords(snapshots[1]!);
      const communities = snapshotRecords(snapshots[2]!);
      const posts = snapshotRecords(snapshots[3]!);
      const comments = snapshotRecords(snapshots[4]!);
      const reactions = snapshotRecords(snapshots[5]!);
      const reportRows = snapshotRecords(snapshots[6]!);
      const ads = snapshotRecords(snapshots[7]!);
    const since = (days: number) => Date.now() - days * 86_400_000;
    const uniqueActors = (days: number) => new Set(events.filter((event) =>
      Date.parse(String(event.created_at || '')) >= since(days)).map((event) => event.actor_hash)).size;
    const retained = (days: number) => {
      const cohort = users.filter((u) => !u.deleted_at && Date.parse(String(u.createdAt || u.created_at || '')) <= since(days));
      return cohort.length ? Number((cohort.filter((u) => Date.parse(String(u.last_active_at || '')) >=
        Date.parse(String(u.createdAt || u.created_at || '')) + days * 86_400_000).length / cohort.length * 100).toFixed(1)) : 0;
    };
    const recent = (rows: Record<string, unknown>[], field: string, days: number) =>
      rows.filter((row) => Date.parse(String(row[field] || '')) >= since(days));
    const activeCreators = (rows: Record<string, unknown>[]) => new Set(rows.map((row) => row.author_id).filter(Boolean)).size;
    const activeCommunities = communities.filter((row) => !row.deleted_at);
    const activePosts = posts.filter((row) => !row.deleted_at);
    const activeComments = comments.filter((row) => !row.deleted_at);
    const adData = ads.reduce((acc, ad) => ({
      impressions: acc.impressions + Number(ad.impression_count || 0),
      clicks: acc.clicks + Number(ad.click_count || 0),
      activeCampaigns: acc.activeCampaigns + (ad.status === 'active' ? 1 : 0),
    }), { impressions: 0, clicks: 0, activeCampaigns: 0 });
    const locationCounts = new Map<string, { location_name: string; location_type: string; post_count: number }>();
    for (const post of recent(activePosts, 'created_at', 30)) {
      const locationId = String(post.barrio_id || post.municipality_id || '');
      if (!locationId) continue;
      const item = locationCounts.get(locationId) || {
        location_name: locationId, location_type: post.barrio_id ? 'barrio' : 'municipality', post_count: 0,
      };
      item.post_count += 1;
      locationCounts.set(locationId, item);
    }
    const openReports = reportRows.filter((report) => ['open', 'in_review'].includes(String(report.status))).length;
    return c.json({
      privacyNote: 'Estadísticas agregadas sin vigilancia individual.',
      engagement: {
        dau: uniqueActors(1), wau: uniqueActors(7), mau: uniqueActors(30),
        retentionD1Percent: retained(1), retentionD7Percent: retained(7), retentionD30Percent: retained(30),
        dailySignups: recent(users, 'createdAt', 1).length + recent(users, 'created_at', 1).length,
        dailyPosts: recent(activePosts, 'created_at', 1).length,
        postingUsers30d: activeCreators(recent(activePosts, 'created_at', 30)),
        commentingUsers30d: activeCreators(recent(activeComments, 'created_at', 30)),
      },
      totals: {
        totalUsers: users.filter((u) => !u.deleted_at).length, activeCommunities: activeCommunities.length,
        totalPosts: activePosts.length, totalComments: activeComments.length, totalReactions: reactions.length,
      },
      moderation: { openReports },
      advertising: adData,
      activityByLocation: [...locationCounts.values()].sort((a, b) => b.post_count - a.post_count).slice(0, 10),
      quota: await quotaSnapshot(firestore),
    });
  });

  routes.get('/admin/users', async (c) => {
    const admin = requireRoles(c, ['super_admin', 'global_moderator']);
    if (admin instanceof Response) return admin;
    const limit = intQuery(c.req.query('limit'), 50, 100);
    const users = await listByQuery(firestore.collection('users').orderBy('createdAt', 'desc'), 1000);
    const visible = users.filter((user) => !user.deleted_at).slice(0, limit).map((user) => ({
      id: user.id, username: user.username, display_name: user.displayName,
      status: user.status, created_at: user.createdAt, last_active_at: user.last_active_at ?? null,
      municipality_name: user.municipality_id ?? user.municipalityId ?? null,
      admin_roles: Array.isArray(user.adminRoles) ? user.adminRoles.join(',') : '',
    }));
    return c.json({ users: visible });
  });

  routes.post('/admin/roles', async (c) => {
    const admin = requireRoles(c, ['super_admin']);
    if (admin instanceof Response) return admin;
    const schema = z.object({
      userId: z.string().min(1),
      role: z.enum(['super_admin', 'global_moderator', 'finance_admin', 'ads_admin']),
      action: z.enum(['grant', 'revoke']),
    });
    const parsed = validBody(c, schema, await requestBody(c), 'Datos de rol inválidos');
    if (parsed instanceof Response) return parsed;
    if (parsed.userId === admin.id && parsed.role === 'super_admin' && parsed.action === 'revoke') {
      return failure(c, 400, 'BAD_REQUEST', 'No puedes revocar tu propio rol de super_admin');
    }
    const userRef = firestore.collection('users').doc(parsed.userId);
    const roleRef = firestore.collection('admin_roles').doc(`${parsed.userId}_${parsed.role}`);
    const userSnapshot = await userRef.get();
    if (!userSnapshot.exists || userSnapshot.get('deleted_at')) return failure(c, 404, 'NOT_FOUND', 'Usuario no encontrado');
    await firestore.runTransaction(async (transaction) => {
      const currentUser = await transaction.get(userRef);
      if (!currentUser.exists || currentUser.get('deleted_at')) throw new Error('USER_NOT_FOUND');
      const currentRoles = Array.isArray(currentUser.get('adminRoles')) ? currentUser.get('adminRoles') as string[] : [];
      const nextRoles = parsed.action === 'grant'
        ? [...new Set([...currentRoles, parsed.role])]
        : currentRoles.filter((role) => role !== parsed.role);
      transaction.update(userRef, { adminRoles: nextRoles, updatedAt: now() });
      transaction.set(roleRef, {
        user_id: parsed.userId, role: parsed.role, granted_by: parsed.action === 'grant' ? admin.id : null,
        granted_at: parsed.action === 'grant' ? now() : null,
        revoked_at: parsed.action === 'revoke' ? now() : null,
      }, { merge: true });
      const auditRef = firestore.collection('audit_logs').doc(id('aud'));
      transaction.create(auditRef, {
        actor_id: admin.id, action: `admin_role_${parsed.action}`, target_type: 'user', target_id: parsed.userId,
        metadata_json: JSON.stringify({ role: parsed.role }), ip_hash: c.get('ipHash') || null,
        request_id: c.get('requestId') || null, created_at: now(),
      });
    });
    return c.json({ success: true, userId: parsed.userId, role: parsed.role, action: parsed.action });
  });

  routes.get('/admin/audit-logs', async (c) => {
    const admin = requireRoles(c, ['super_admin', 'global_moderator']);
    if (admin instanceof Response) return admin;
    const limit = intQuery(c.req.query('limit'), 50, 200);
    const snapshot = await firestore.collection('audit_logs').orderBy('created_at', 'desc').limit(limit).get();
    const logs = [];
    for (const doc of snapshot.docs) {
      const row = doc.data();
      const actor = row.actor_id ? await firestore.collection('users').doc(String(row.actor_id)).get() : null;
      logs.push({
        id: doc.id, actor_id: row.actor_id ?? null, actor_username: actor?.get('username') ?? null,
        action: row.action, target_type: row.target_type, target_id: row.target_id ?? null,
        metadata_json: row.metadata_json ?? '{}', created_at: row.created_at,
      });
    }
    return c.json({ logs });
  });

  routes.get('/admin/config', async (c) => {
    const admin = requireRoles(c, ['global_moderator', 'finance_admin', 'ads_admin']);
    if (admin instanceof Response) return admin;
    const snapshot = await firestore.collection('platform_config').get();
    return c.json({
      config: snapshot.docs.filter((doc) => doc.id !== 'admin_bootstrap').map((doc) => ({
        key: doc.id, value_json: JSON.stringify(doc.get('value')), updated_at: doc.get('updated_at') ?? null,
      })),
    });
  });

  routes.patch('/admin/config', async (c) => {
    const admin = requireRoles(c, ['super_admin']);
    if (admin instanceof Response) return admin;
    const parsed = validBody(c, z.object({ key: z.string().min(2).max(60), value: z.unknown() }), await requestBody(c), 'Configuración inválida');
    if (parsed instanceof Response) return parsed;
    if (parsed.key === 'admin_bootstrap') return failure(c, 400, 'BAD_REQUEST', 'Esta configuración está reservada');
    const ref = firestore.collection('platform_config').doc(parsed.key);
    const batch = firestore.batch();
    batch.set(ref, { value: parsed.value, updated_by: admin.id, updated_at: now() }, { merge: true });
    await writeAudit(firestore, c, {
      actorId: admin.id, action: 'platform_config_updated', targetType: 'config',
      targetId: parsed.key, metadata: { value: parsed.value },
    }, batch);
    await batch.commit();
    return c.json({ updated: true, key: parsed.key, value: parsed.value });
  });

  routes.get('/admin/quota', async (c) => {
    const admin = requireRoles(c, ['global_moderator', 'finance_admin', 'ads_admin']);
    if (admin instanceof Response) return admin;
    return c.json(await quotaSnapshot(firestore));
  });

  routes.use('/finance/*', async (c, next) => {
    const user = requireRoles(c, ['finance_admin']);
    if (user instanceof Response) return user;
    await next();
  });

  routes.post('/finance/entries', async (c) => {
    const admin = authenticated(c)!;
    const parsed = validBody(c, createEntrySchema, await requestBody(c), 'Movimiento financiero inválido');
    if (parsed instanceof Response) return parsed;
    if (parsed.entryType === 'income' && !['estimated', 'invoiced', 'collected'].includes(parsed.stage)) {
      return failure(c, 400, 'BAD_REQUEST', 'Los ingresos deben registrarse como estimated, invoiced o collected');
    }
    if (parsed.entryType === 'expense' && !['estimated', 'accrued', 'paid'].includes(parsed.stage)) {
      return failure(c, 400, 'BAD_REQUEST', 'Los gastos deben registrarse como estimated, accrued o paid');
    }
    const entryId = id('fin');
    const ref = firestore.collection('financial_entries').doc(entryId);
    const batch = firestore.batch();
    batch.create(ref, {
      entry_type: parsed.entryType, stage: parsed.stage, category: parsed.category,
      amount_cop: parsed.amountCop, description: parsed.description.trim(),
      advertiser_id: parsed.advertiserId ?? null, reference_month: parsed.referenceMonth,
      recorded_by: admin.id, created_at: now(),
    });
    await writeAudit(firestore, c, {
      actorId: admin.id, action: 'finance_entry_created', targetType: 'financial_entry',
      targetId: entryId, metadata: {
        entryType: parsed.entryType, stage: parsed.stage, amountCop: parsed.amountCop, category: parsed.category,
      },
    }, batch);
    await batch.commit();
    return c.json({ id: entryId, ...parsed }, 201);
  });

  routes.get('/finance/entries', async (c) => {
    const month = c.req.query('month');
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return failure(c, 400, 'BAD_REQUEST', 'Formato de mes inválido');
    let rows = await listByQuery(firestore.collection('financial_entries').orderBy('created_at', 'desc'), 1000);
    if (month) rows = rows.filter((row) => row.reference_month === month);
    else rows = rows.slice(0, 200);
    return c.json({ entries: rows });
  });

  routes.get('/finance/summary', async (c) => {
    const month = c.req.query('month') || null;
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return failure(c, 400, 'BAD_REQUEST', 'Formato de mes inválido');
    const [entries, events] = await Promise.all([
      listByQuery(firestore.collection('financial_entries'), 5000),
      listByQuery(firestore.collection('analytics_events').where('created_at', '>=', new Date(Date.now() - 30 * 86_400_000).toISOString()), 5000),
    ]);
    const selected = month ? entries.filter((row) => row.reference_month === month) : entries;
    let incomeEstimatedCop = 0, incomeInvoicedCop = 0, incomeCollectedCop = 0;
    let expenseCashCop = 0, expenseLaborDevCop = 0, expenseTotalCop = 0;
    const byCategory: Record<string, number> = {};
    for (const row of selected) {
      const amount = Number(row.amount_cop || 0);
      const key = `${row.entry_type}:${row.category}`;
      byCategory[key] = (byCategory[key] ?? 0) + amount;
      if (row.entry_type === 'income') {
        if (row.stage === 'estimated') incomeEstimatedCop += amount;
        if (row.stage === 'invoiced') incomeInvoicedCop += amount;
        if (row.stage === 'collected') incomeCollectedCop += amount;
      } else {
        expenseTotalCop += amount;
        if (row.category === 'labor_development') expenseLaborDevCop += amount;
        if (row.stage === 'paid') expenseCashCop += amount;
      }
    }
    const mau = new Set(events.map((event) => event.actor_hash).filter(Boolean)).size;
    const realCashBalanceCop = incomeCollectedCop - expenseCashCop;
    return c.json({
      period: month ?? 'all_time', currency: 'COP',
      accountingRule: 'Las impresiones y clics NO se contabilizan como dinero recibido. Solo ingresos con etapa collected entran en el balance de caja.',
      income: { estimatedCop: incomeEstimatedCop, invoicedCop: incomeInvoicedCop, collectedCop: incomeCollectedCop },
      expenses: { totalOperatingCop: expenseTotalCop, cashPaidCop: expenseCashCop, laborAndDevelopmentCop: expenseLaborDevCop },
      balance: {
        cashBalanceCop: realCashBalanceCop, netProfitIncludingLaborCop: incomeCollectedCop - expenseTotalCop,
        breakEvenReached: incomeCollectedCop >= expenseTotalCop && expenseTotalCop >= 0,
        breakEvenGapCop: Math.max(0, expenseTotalCop - incomeCollectedCop), mau,
        arpuCollectedCop: mau > 0 ? Math.round(incomeCollectedCop / mau) : 0,
      },
      projections: {
        threeMonthEstimatedRevenueCop: (incomeCollectedCop + incomeInvoicedCop) * 3,
        threeMonthOperatingCostCop: expenseTotalCop * 3,
      },
      byCategory,
    });
  });

  routes.post('/ads/advertisers', async (c) => {
    const user = requireUser(c);
    if (user instanceof Response) return user;
    const parsed = validBody(c, createAdvertiserSchema, await requestBody(c), 'Datos de anunciante inválidos');
    if (parsed instanceof Response) return parsed;
    const advertiserId = id('adv');
    const ref = firestore.collection('advertisers').doc(advertiserId);
    const data = {
      owner_user_id: user.id, business_name: parsed.businessName.trim(), category: parsed.category,
      description: parsed.description.trim(), logo_url: parsed.logoUrl ?? null,
      contact_email: parsed.contactEmail ?? null, contact_phone: parsed.contactPhone ?? null,
      website_url: parsed.websiteUrl ?? null, municipality_id: parsed.municipalityId ?? 'loc_bucaramanga',
      barrio_id: parsed.barrioId ?? null, status: 'pending', created_at: now(), updated_at: now(),
    };
    await ref.create(data);
    return c.json({ advertiser: { id: advertiserId, ...data } }, 201);
  });

  routes.get('/ads/advertisers/mine', async (c) => {
    const user = requireUser(c);
    if (user instanceof Response) return user;
    const rows = await listByQuery(firestore.collection('advertisers').where('owner_user_id', '==', user.id), 500);
    rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    return c.json({ advertisers: rows });
  });

  routes.post('/ads/advertisers/:id/review', async (c) => {
    const admin = requireRoles(c, ['ads_admin']);
    if (admin instanceof Response) return admin;
    const parsed = validBody(c, z.object({ status: z.enum(['approved', 'rejected', 'suspended']) }), await requestBody(c), 'Estado inválido');
    if (parsed instanceof Response) return parsed;
    const ref = firestore.collection('advertisers').doc(c.req.param('id'));
    const snapshot = await ref.get();
    if (!snapshot.exists) return failure(c, 404, 'NOT_FOUND', 'Anunciante no encontrado');
    const batch = firestore.batch();
    batch.update(ref, { status: parsed.status, updated_at: now() });
    await writeAudit(firestore, c, {
      actorId: admin.id, action: `advertiser_${parsed.status}`, targetType: 'advertiser', targetId: ref.id,
    }, batch);
    await batch.commit();
    return c.json({ id: ref.id, status: parsed.status });
  });

  routes.post('/ads/campaigns', async (c) => {
    const user = requireUser(c);
    if (user instanceof Response) return user;
    const parsed = validBody(c, createAdSchema, await requestBody(c), 'Datos de anuncio inválidos');
    if (parsed instanceof Response) return parsed;
    const advertiser = await firestore.collection('advertisers').doc(parsed.advertiserId).get();
    if (!advertiser.exists) return failure(c, 404, 'NOT_FOUND', 'Anunciante no encontrado');
    if (advertiser.get('owner_user_id') !== user.id && !isAdAdmin(user)) {
      return failure(c, 403, 'FORBIDDEN', 'No eres propietario de este perfil comercial');
    }
    const adId = id('ad');
    const data = {
      advertiser_id: parsed.advertiserId, title: parsed.title.trim(), body: parsed.body.trim(),
      image_url: parsed.imageUrl ?? null, cta_label: parsed.ctaLabel.trim(), target_url: parsed.targetUrl,
      target_municipality_id: parsed.targetMunicipalityId ?? 'loc_bucaramanga',
      target_barrio_id: parsed.targetBarrioId ?? null, target_university_id: parsed.targetUniversityId ?? null,
      target_tags_json: JSON.stringify(parsed.targetTags), frequency_cap_per_user_day: parsed.frequencyCapPerUserDay,
      status: 'pending', starts_at: parsed.startsAt ?? null, ends_at: parsed.endsAt ?? null,
      impression_count: 0, click_count: 0, rejection_reason: null, created_at: now(), updated_at: now(),
    };
    await firestore.collection('advertisements').doc(adId).create(data);
    return c.json({ campaign: { id: adId, ...data } }, 201);
  });

  routes.get('/ads/campaigns', async (c) => {
    const user = requireUser(c);
    if (user instanceof Response) return user;
    const ads = await listByQuery(firestore.collection('advertisements'), 1000);
    const advertisers = await listByQuery(firestore.collection('advertisers'), 1000);
    const advertiserById = new Map(advertisers.map((advertiser) => [String(advertiser.id), advertiser]));
    const admin = isAdAdmin(user);
    const campaigns = ads.filter((ad) => {
      const advertiser = advertiserById.get(String(ad.advertiser_id));
      return advertiser && (admin || advertiser.owner_user_id === user.id);
    }).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .slice(0, 100).map((ad) => {
        const advertiser = advertiserById.get(String(ad.advertiser_id))!;
        const impressions = Number(ad.impression_count || 0);
        const clicks = Number(ad.click_count || 0);
        return {
          ...ad, business_name: advertiser.business_name, business_category: advertiser.category,
          ctrPercent: impressions > 0 ? Number((clicks / impressions * 100).toFixed(2)) : 0,
        };
      });
    return c.json({ campaigns });
  });

  routes.patch('/ads/campaigns/:id/status', async (c) => {
    const user = requireUser(c);
    if (user instanceof Response) return user;
    const adId = c.req.param('id');
    const parsed = validBody(c, z.object({
      status: z.enum(['approved', 'active', 'paused', 'rejected', 'ended']),
      rejectionReason: z.string().max(300).optional(),
    }), await requestBody(c), 'Estado inválido');
    if (parsed instanceof Response) return parsed;
    const ref = firestore.collection('advertisements').doc(adId);
    const snapshot = await ref.get();
    if (!snapshot.exists) return failure(c, 404, 'NOT_FOUND', 'Campaña no encontrada');
    const advertiser = await firestore.collection('advertisers').doc(String(snapshot.get('advertiser_id'))).get();
    if (!advertiser.exists) return failure(c, 404, 'NOT_FOUND', 'Anunciante no encontrado');
    const admin = isAdAdmin(user);
    const currentStatus = String(snapshot.get('status'));
    if (!admin) {
      if (advertiser.get('owner_user_id') !== user.id) return failure(c, 403, 'FORBIDDEN', 'No tienes permisos para esta campaña');
      if (!['paused', 'active'].includes(parsed.status) ||
          !['approved', 'active', 'paused'].includes(currentStatus)) {
        return failure(c, 403, 'FORBIDDEN', 'Solo administradores pueden aprobar o rechazar campañas');
      }
    }
    const batch = firestore.batch();
    batch.update(ref, { status: parsed.status, rejection_reason: parsed.rejectionReason ?? null, updated_at: now() });
    await writeAudit(firestore, c, {
      actorId: user.id, action: `ad_campaign_${parsed.status}`, targetType: 'advertisement', targetId: adId,
    }, batch);
    await batch.commit();
    return c.json({ id: adId, status: parsed.status });
  });

  routes.post('/ads/campaigns/:id/events', async (c) => {
    if (!(await allowRate(firestore, c, 'ad_event', 60, 60_000))) {
      return failure(c, 429, 'RATE_LIMITED', 'Demasiados eventos de anuncios');
    }
    const adId = c.req.param('id');
    const viewer = authenticated(c);
    const parsed = validBody(c, z.object({
      eventType: z.enum(['impression', 'click']), approxLocationId: z.string().nullable().optional(),
    }), await requestBody(c), 'Tipo de evento inválido');
    if (parsed instanceof Response) return parsed;
    const userHash = sha256(
      `${secrets.analyticsSalt()}:${viewer?.id ?? (c.get('ipHash') || c.get('requestId'))}`
    );
    const adRef = firestore.collection('advertisements').doc(adId);
    const eventId = id('adev');
    const eventRef = firestore.collection('ad_events').doc(eventId);
    const dedupRef = firestore.collection('ad_event_dedup').doc(sha256(`${adId}:${userHash}:${parsed.eventType}`));
    let recorded = false;
    await firestore.runTransaction(async (transaction) => {
      const ad = await transaction.get(adRef);
      if (!ad.exists || ad.get('status') !== 'active') throw new Error('AD_NOT_ACTIVE');
      const dedup = await transaction.get(dedupRef);
      if (dedup.exists && Date.now() - Date.parse(String(dedup.get('created_at') || '')) < 120_000) return;
      const column = parsed.eventType === 'impression' ? 'impression_count' : 'click_count';
      const timestamp = now();
      transaction.create(eventRef, {
        ad_id: adId, user_hash: userHash, event_type: parsed.eventType,
        approx_location_id: parsed.approxLocationId ?? null, created_at: timestamp,
      });
      transaction.set(dedupRef, { created_at: timestamp });
      transaction.update(adRef, { [column]: Number(ad.get(column) || 0) + 1 });
      recorded = true;
    }).catch((error: unknown) => {
      if (error instanceof Error && error.message === 'AD_NOT_ACTIVE') return;
      throw error;
    });
    const freshAd = await adRef.get();
    if (!freshAd.exists || freshAd.get('status') !== 'active') return failure(c, 404, 'NOT_FOUND', 'Anuncio no activo');
    if (!recorded) return c.json({ recorded: false, deduplicated: true });
    return c.json({ recorded: true });
  });

  return routes;
}
