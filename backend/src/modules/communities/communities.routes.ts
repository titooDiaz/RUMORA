import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../../types';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors';
import { generateId, generateRandomToken, slugify } from '../../shared/crypto';
import { requireAuth } from '../../middleware/auth';
import { dispatchNotification } from '../notifications/notifications.service';
import { writeAuditLog } from '../../shared/audit';

const createCommunitySchema = z.object({
  name: z.string().min(3).max(60),
  description: z.string().max(500).default(''),
  avatarUrl: z.string().url().max(500).nullable().optional(),
  category: z.string().min(2).max(40).default('general'),
  municipalityId: z.string().nullable().optional(),
  barrioId: z.string().nullable().optional(),
  universityId: z.string().nullable().optional(),
  visibility: z.enum(['public', 'private']).default('public'),
  membershipMode: z.enum(['open', 'approval']).default('open'),
  rules: z.array(z.string().min(2).max(200)).max(15).default([]),
});

const updateCommunitySchema = createCommunitySchema.partial();

const joinRequestSchema = z.object({
  message: z.string().max(300).optional(),
});

const inviteSchema = z.object({
  inviteeUserId: z.string().optional(),
});

export async function getCommunityMembership(
  db: D1Database,
  communityId: string,
  userId: string
): Promise<{ role: string; status: string } | null> {
  return db
    .prepare(`SELECT role, status FROM community_members WHERE community_id = ? AND user_id = ?`)
    .bind(communityId, userId)
    .first<{ role: string; status: string }>();
}

export async function canViewCommunityContent(
  db: D1Database,
  communityId: string,
  userId: string | null,
  isGlobalAdmin = false
): Promise<boolean> {
  const comm = await db
    .prepare(`SELECT visibility, deleted_at FROM communities WHERE id = ?`)
    .bind(communityId)
    .first<{ visibility: string; deleted_at: string | null }>();
  if (!comm || comm.deleted_at) return false;
  if (comm.visibility === 'public' || isGlobalAdmin) return true;
  if (!userId) return false;
  const mem = await getCommunityMembership(db, communityId, userId);
  return mem?.status === 'active';
}

export const communitiesRoutes = new Hono<AppBindings>();

// GET /api/v1/communities
communitiesRoutes.get('/', async (c) => {
  const viewer = c.get('user');
  const q = (c.req.query('q') || '').trim();
  const municipalityId = c.req.query('municipalityId');
  const universityId = c.req.query('universityId');
  const category = c.req.query('category');
  const mineOnly = c.req.query('mine') === 'true';
  const limit = Math.min(40, Math.max(1, Number(c.req.query('limit') || 20)));
  const offset = Math.max(0, Number(c.req.query('offset') || 0));

  const clauses = ['c.deleted_at IS NULL'];
  const params: unknown[] = [];

  if (q) {
    clauses.push('(c.name LIKE ? OR c.description LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  if (municipalityId) {
    clauses.push('c.municipality_id = ?');
    params.push(municipalityId);
  }
  if (universityId) {
    clauses.push('c.university_id = ?');
    params.push(universityId);
  }
  if (category) {
    clauses.push('c.category = ?');
    params.push(category);
  }
  if (mineOnly && viewer) {
    clauses.push(`c.id IN (SELECT community_id FROM community_members WHERE user_id = ? AND status = 'active')`);
    params.push(viewer.id);
  }

  const rows = await c.env.DB.prepare(
    `SELECT c.id, c.slug, c.name, c.description, c.avatar_url, c.category,
            c.municipality_id, c.barrio_id, c.university_id,
            c.visibility, c.membership_mode, c.rules_json, c.owner_id,
            c.member_count, c.post_count, c.is_abandoned, c.created_at,
            lm.name AS municipality_name, lb.name AS barrio_name, lu.name AS university_name,
            cm.role AS my_role, cm.status AS my_membership_status
     FROM communities c
     LEFT JOIN locations lm ON lm.id = c.municipality_id
     LEFT JOIN locations lb ON lb.id = c.barrio_id
     LEFT JOIN locations lu ON lu.id = c.university_id
     LEFT JOIN community_members cm ON cm.community_id = c.id AND cm.user_id = ?
     WHERE ${clauses.join(' AND ')}
     ORDER BY c.member_count DESC, c.created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(viewer?.id ?? null, ...params, limit, offset)
    .all<Record<string, unknown>>();

  return c.json({
    communities: (rows.results ?? []).map((r) => ({
      ...r,
      rules: JSON.parse(String(r.rules_json || '[]')),
      isAbandoned: r.is_abandoned === 1,
    })),
  });
});

// POST /api/v1/communities (Any authenticated user can create a community)
communitiesRoutes.post('/', requireAuth, async (c) => {
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createCommunitySchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest('Datos de comunidad inválidos', parsed.error.flatten());
  }

  const d = parsed.data;
  const baseSlug = slugify(d.name) || 'comunidad';
  let slug = baseSlug;
  const existing = await c.env.DB.prepare(`SELECT id FROM communities WHERE slug = ?`).bind(slug).first();
  if (existing) {
    slug = `${baseSlug}-${Math.floor(100 + Math.random() * 899)}`;
  }

  const commId = generateId('com');
  const ownerRoleId = generateId('crl');
  const modRoleId = generateId('crl');
  const memRoleId = generateId('crl');

  await c.env.DB.prepare(
    `INSERT INTO communities
       (id, slug, name, description, avatar_url, category, municipality_id, barrio_id, university_id,
        visibility, membership_mode, rules_json, owner_id, member_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  )
    .bind(
      commId,
      slug,
      d.name.trim(),
      d.description.trim(),
      d.avatarUrl ?? null,
      d.category,
      d.municipalityId ?? 'loc_bucaramanga',
      d.barrioId ?? null,
      d.universityId ?? null,
      d.visibility,
      d.membershipMode,
      JSON.stringify(d.rules),
      user.id
    )
    .run();

  // Seed default community roles
  await c.env.DB.prepare(
    `INSERT INTO community_roles (id, community_id, name, permissions_json) VALUES
       (?, ?, 'owner', '["manage_settings","manage_roles","approve_members","moderate_content","transfer_ownership","delete_community"]'),
       (?, ?, 'moderator', '["approve_members","moderate_content","invite_members"]'),
       (?, ?, 'member', '["create_post","comment","react","vote"]')`
  )
    .bind(ownerRoleId, commId, modRoleId, commId, memRoleId, commId)
    .run();

  await c.env.DB.prepare(
    `INSERT INTO community_members (id, community_id, user_id, role_id, role, status)
     VALUES (?, ?, ?, ?, 'owner', 'active')`
  )
    .bind(generateId('cm'), commId, user.id, ownerRoleId)
    .run();

  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO follows (follower_id, target_type, target_id) VALUES (?, 'community', ?)`
  )
    .bind(user.id, commId)
    .run();

  const created = await c.env.DB.prepare(`SELECT * FROM communities WHERE id = ?`).bind(commId).first();
  return c.json({ community: { ...created, rules: d.rules } }, 201);
});

// GET /api/v1/communities/:idOrSlug
communitiesRoutes.get('/:idOrSlug', async (c) => {
  const key = c.req.param('idOrSlug');
  const viewer = c.get('user');

  const comm = await c.env.DB.prepare(
    `SELECT c.*, lm.name AS municipality_name, lb.name AS barrio_name, lu.name AS university_name,
            u.username AS owner_username, u.display_name AS owner_display_name
     FROM communities c
     LEFT JOIN locations lm ON lm.id = c.municipality_id
     LEFT JOIN locations lb ON lb.id = c.barrio_id
     LEFT JOIN locations lu ON lu.id = c.university_id
     LEFT JOIN users u ON u.id = c.owner_id
     WHERE (c.id = ? OR c.slug = ?) AND c.deleted_at IS NULL`
  )
    .bind(key, key)
    .first<Record<string, unknown>>();

  if (!comm) throw notFound('Comunidad no encontrada');

  const membership = viewer
    ? await getCommunityMembership(c.env.DB, String(comm.id), viewer.id)
    : null;

  const isGlobalAdmin = (viewer?.adminRoles.length ?? 0) > 0;
  const canAccessContent =
    comm.visibility === 'public' || membership?.status === 'active' || isGlobalAdmin;

  return c.json({
    community: {
      ...comm,
      rules: JSON.parse(String(comm.rules_json || '[]')),
      isAbandoned: comm.is_abandoned === 1,
      myRole: membership?.role ?? null,
      myMembershipStatus: membership?.status ?? null,
      canAccessContent,
    },
  });
});

// PATCH /api/v1/communities/:id (Owner only)
communitiesRoutes.patch('/:id', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const user = c.get('user')!;
  const mem = await getCommunityMembership(c.env.DB, commId, user.id);
  const isGlobalAdmin = user.adminRoles.includes('super_admin');
  if (mem?.role !== 'owner' && !isGlobalAdmin) {
    throw forbidden('Solo el propietario de la comunidad puede editar su configuración');
  }

  const body = await c.req.json().catch(() => null);
  const parsed = updateCommunitySchema.safeParse(body);
  if (!parsed.success) throw badRequest('Datos inválidos', parsed.error.flatten());

  const d = parsed.data;
  const map: Array<[string, unknown]> = [
    ['name', d.name?.trim()],
    ['description', d.description?.trim()],
    ['avatar_url', d.avatarUrl],
    ['category', d.category],
    ['municipality_id', d.municipalityId],
    ['barrio_id', d.barrioId],
    ['university_id', d.universityId],
    ['visibility', d.visibility],
    ['membership_mode', d.membershipMode],
    ['rules_json', d.rules !== undefined ? JSON.stringify(d.rules) : undefined],
  ];

  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [col, val] of map) {
    if (val !== undefined) {
      sets.push(`${col} = ?`);
      params.push(val);
    }
  }
  if (sets.length > 0) {
    sets.push(`updated_at = datetime('now')`);
    params.push(commId);
    await c.env.DB.prepare(`UPDATE communities SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...params)
      .run();
  }

  const updated = await c.env.DB.prepare(`SELECT * FROM communities WHERE id = ?`).bind(commId).first();
  return c.json({ community: updated });
});

// DELETE /api/v1/communities/:id (Soft delete by owner or super_admin)
communitiesRoutes.delete('/:id', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const user = c.get('user')!;
  const mem = await getCommunityMembership(c.env.DB, commId, user.id);
  const isGlobalAdmin = user.adminRoles.includes('super_admin');
  if (mem?.role !== 'owner' && !isGlobalAdmin) {
    throw forbidden('Solo el propietario o un administrador global puede eliminar esta comunidad');
  }

  await c.env.DB.prepare(`UPDATE communities SET deleted_at = datetime('now') WHERE id = ?`)
    .bind(commId)
    .run();

  await writeAuditLog(c.env.DB, {
    actorId: user.id,
    action: 'community_deleted',
    targetType: 'community',
    targetId: commId,
    ipHash: c.get('ipHash'),
  });

  return c.json({ deleted: true });
});

// POST /api/v1/communities/:id/join (direct join OR join request depending on membership_mode)
communitiesRoutes.post('/:id/join', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => ({}));
  const parsed = joinRequestSchema.safeParse(body);

  const comm = await c.env.DB.prepare(
    `SELECT id, name, owner_id, membership_mode FROM communities WHERE id = ? AND deleted_at IS NULL`
  )
    .bind(commId)
    .first<{ id: string; name: string; owner_id: string; membership_mode: string }>();

  if (!comm) throw notFound('Comunidad no encontrada');

  const existing = await getCommunityMembership(c.env.DB, commId, user.id);
  if (existing?.status === 'banned') {
    throw forbidden('Has sido restringido de participar en esta comunidad');
  }
  if (existing?.status === 'active') {
    return c.json({ status: 'active', alreadyMember: true });
  }

  const nextStatus = comm.membership_mode === 'approval' ? 'pending' : 'active';

  await c.env.DB.prepare(
    `INSERT INTO community_members (id, community_id, user_id, role, status, request_message)
     VALUES (?, ?, ?, 'member', ?, ?)
     ON CONFLICT(community_id, user_id) DO UPDATE SET
       status = excluded.status,
       role = 'member',
       request_message = excluded.request_message,
       updated_at = datetime('now')`
  )
    .bind(generateId('cm'), commId, user.id, nextStatus, parsed.success ? parsed.data.message ?? null : null)
    .run();

  if (nextStatus === 'active') {
    await c.env.DB.prepare(`UPDATE communities SET member_count = member_count + 1 WHERE id = ?`)
      .bind(commId)
      .run();
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO follows (follower_id, target_type, target_id) VALUES (?, 'community', ?)`
    )
      .bind(user.id, commId)
      .run();
  } else {
    // Notify owner about pending join request
    await dispatchNotification(c.env, {
      userId: comm.owner_id,
      type: 'join_request',
      title: `Solicitud en ${comm.name}`,
      body: `@${user.username} solicitó unirse a tu comunidad`,
      data: { communityId: commId, applicantUserId: user.id },
      dedupKey: `join_req:${commId}:${user.id}`,
    });
  }

  return c.json({ status: nextStatus });
});

// GET /api/v1/communities/:id/requests (Owner & moderators)
communitiesRoutes.get('/:id/requests', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const user = c.get('user')!;
  const mem = await getCommunityMembership(c.env.DB, commId, user.id);
  if (!mem || mem.status !== 'active' || (mem.role !== 'owner' && mem.role !== 'moderator')) {
    throw forbidden('Solo propietarios y moderadores pueden ver las solicitudes');
  }

  const rows = await c.env.DB.prepare(
    `SELECT cm.user_id, cm.request_message, cm.updated_at AS requested_at,
            u.username, u.display_name, u.avatar_url
     FROM community_members cm
     JOIN users u ON u.id = cm.user_id
     WHERE cm.community_id = ? AND cm.status = 'pending'
     ORDER BY cm.updated_at ASC`
  )
    .bind(commId)
    .all();

  return c.json({ requests: rows.results ?? [] });
});

// POST /api/v1/communities/:id/requests/:userId/review
communitiesRoutes.post('/:id/requests/:userId/review', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const applicantId = c.req.param('userId');
  const reviewer = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const decision = z.object({ decision: z.enum(['approve', 'reject']) }).safeParse(body);
  if (!decision.success) throw badRequest('Decisión debe ser approve o reject');

  const mem = await getCommunityMembership(c.env.DB, commId, reviewer.id);
  if (!mem || mem.status !== 'active' || (mem.role !== 'owner' && mem.role !== 'moderator')) {
    throw forbidden('No autorizado para revisar solicitudes');
  }

  const pending = await c.env.DB.prepare(
    `SELECT id FROM community_members WHERE community_id = ? AND user_id = ? AND status = 'pending'`
  )
    .bind(commId, applicantId)
    .first();
  if (!pending) throw notFound('Solicitud pendiente no encontrada');

  const newStatus = decision.data.decision === 'approve' ? 'active' : 'rejected';
  await c.env.DB.prepare(
    `UPDATE community_members SET status = ?, reviewed_by = ?, updated_at = datetime('now')
     WHERE community_id = ? AND user_id = ?`
  )
    .bind(newStatus, reviewer.id, commId, applicantId)
    .run();

  if (newStatus === 'active') {
    await c.env.DB.prepare(`UPDATE communities SET member_count = member_count + 1 WHERE id = ?`)
      .bind(commId)
      .run();
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO follows (follower_id, target_type, target_id) VALUES (?, 'community', ?)`
    )
      .bind(applicantId, commId)
      .run();

    const comm = await c.env.DB.prepare(`SELECT name FROM communities WHERE id = ?`)
      .bind(commId)
      .first<{ name: string }>();
    await dispatchNotification(c.env, {
      userId: applicantId,
      type: 'join_accepted',
      title: 'Solicitud aceptada',
      body: `Ya eres miembro de ${comm?.name ?? 'la comunidad'}`,
      data: { communityId: commId },
      dedupKey: `join_acc:${commId}:${applicantId}`,
    });
  }

  return c.json({ status: newStatus });
});

// POST /api/v1/communities/:id/invites
communitiesRoutes.post('/:id/invites', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => ({}));
  const parsed = inviteSchema.safeParse(body);

  const mem = await getCommunityMembership(c.env.DB, commId, user.id);
  if (!mem || mem.status !== 'active') throw forbidden('Debes ser miembro activo para invitar');

  const inviteId = generateId('inv');
  const code = generateRandomToken(8);
  await c.env.DB.prepare(
    `INSERT INTO community_invites (id, community_id, inviter_id, invitee_id, invite_code, expires_at)
     VALUES (?, ?, ?, ?, ?, datetime('now', '+7 days'))`
  )
    .bind(inviteId, commId, user.id, parsed.success ? parsed.data.inviteeUserId ?? null : null, code)
    .run();

  return c.json({ inviteId, inviteCode: code }, 201);
});

// POST /api/v1/communities/invites/:code/accept
communitiesRoutes.post('/invites/:code/accept', requireAuth, async (c) => {
  const code = c.req.param('code');
  const user = c.get('user')!;

  const invite = await c.env.DB.prepare(
    `SELECT * FROM community_invites WHERE invite_code = ? AND status = 'pending' AND expires_at > datetime('now')`
  )
    .bind(code)
    .first<{ id: string; community_id: string; invitee_id: string | null }>();

  if (!invite) throw notFound('Invitación inválida o expirada');
  if (invite.invitee_id && invite.invitee_id !== user.id) {
    throw forbidden('Esta invitación está asignada a otro usuario');
  }

  await c.env.DB.prepare(
    `INSERT INTO community_members (id, community_id, user_id, role, status)
     VALUES (?, ?, ?, 'member', 'active')
     ON CONFLICT(community_id, user_id) DO UPDATE SET status = 'active', updated_at = datetime('now')`
  )
    .bind(generateId('cm'), invite.community_id, user.id)
    .run();

  await c.env.DB.prepare(`UPDATE communities SET member_count = member_count + 1 WHERE id = ?`)
    .bind(invite.community_id)
    .run();
  await c.env.DB.prepare(`UPDATE community_invites SET status = 'accepted' WHERE id = ?`)
    .bind(invite.id)
    .run();

  return c.json({ joined: true, communityId: invite.community_id });
});

// POST /api/v1/communities/:id/moderators/:userId (Owner designates moderator)
communitiesRoutes.post('/:id/moderators/:userId', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const targetUserId = c.req.param('userId');
  const user = c.get('user')!;

  const myMem = await getCommunityMembership(c.env.DB, commId, user.id);
  if (myMem?.role !== 'owner') throw forbidden('Solo el propietario puede designar moderadores');

  const targetMem = await getCommunityMembership(c.env.DB, commId, targetUserId);
  if (!targetMem || targetMem.status !== 'active') {
    throw badRequest('El usuario debe ser miembro activo de la comunidad');
  }

  await c.env.DB.prepare(
    `UPDATE community_members SET role = 'moderator', updated_at = datetime('now')
     WHERE community_id = ? AND user_id = ?`
  )
    .bind(commId, targetUserId)
    .run();

  return c.json({ userId: targetUserId, role: 'moderator' });
});

// DELETE /api/v1/communities/:id/moderators/:userId
communitiesRoutes.delete('/:id/moderators/:userId', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const targetUserId = c.req.param('userId');
  const user = c.get('user')!;
  const myMem = await getCommunityMembership(c.env.DB, commId, user.id);
  if (myMem?.role !== 'owner') throw forbidden('Solo el propietario puede retirar moderadores');

  await c.env.DB.prepare(
    `UPDATE community_members SET role = 'member', updated_at = datetime('now')
     WHERE community_id = ? AND user_id = ? AND role = 'moderator'`
  )
    .bind(commId, targetUserId)
    .run();

  return c.json({ userId: targetUserId, role: 'member' });
});

// POST /api/v1/communities/:id/transfer-ownership
communitiesRoutes.post('/:id/transfer-ownership', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ newOwnerId: z.string().min(1) }).safeParse(body);
  if (!parsed.success) throw badRequest('newOwnerId requerido');

  const myMem = await getCommunityMembership(c.env.DB, commId, user.id);
  if (myMem?.role !== 'owner') throw forbidden('Solo el propietario actual puede transferir la propiedad');

  const targetMem = await getCommunityMembership(c.env.DB, commId, parsed.data.newOwnerId);
  if (!targetMem || targetMem.status !== 'active') {
    throw badRequest('El nuevo propietario debe ser miembro activo de la comunidad');
  }

  await c.env.DB.prepare(`UPDATE communities SET owner_id = ?, is_abandoned = 0, updated_at = datetime('now') WHERE id = ?`)
    .bind(parsed.data.newOwnerId, commId)
    .run();
  await c.env.DB.prepare(`UPDATE community_members SET role = 'moderator' WHERE community_id = ? AND user_id = ?`)
    .bind(commId, user.id)
    .run();
  await c.env.DB.prepare(`UPDATE community_members SET role = 'owner' WHERE community_id = ? AND user_id = ?`)
    .bind(commId, parsed.data.newOwnerId)
    .run();

  return c.json({ transferred: true, newOwnerId: parsed.data.newOwnerId });
});

// POST /api/v1/communities/:id/leave (Handles abandoned community succession!)
communitiesRoutes.post('/:id/leave', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const user = c.get('user')!;
  const mem = await getCommunityMembership(c.env.DB, commId, user.id);
  if (!mem || mem.status !== 'active') throw badRequest('No eres miembro activo de esta comunidad');

  await c.env.DB.prepare(
    `UPDATE community_members SET status = 'left', role = 'member', updated_at = datetime('now')
     WHERE community_id = ? AND user_id = ?`
  )
    .bind(commId, user.id)
    .run();
  await c.env.DB.prepare(
    `UPDATE communities SET member_count = MAX(0, member_count - 1) WHERE id = ?`
  )
    .bind(commId)
    .run();
  await c.env.DB.prepare(
    `DELETE FROM follows WHERE follower_id = ? AND target_type = 'community' AND target_id = ?`
  )
    .bind(user.id, commId)
    .run();

  // If the owner left, auto-promote longest-standing moderator or mark community abandoned
  if (mem.role === 'owner') {
    const successor = await c.env.DB.prepare(
      `SELECT user_id FROM community_members
       WHERE community_id = ? AND status = 'active'
       ORDER BY CASE role WHEN 'moderator' THEN 0 ELSE 1 END ASC, joined_at ASC
       LIMIT 1`
    )
      .bind(commId)
      .first<{ user_id: string }>();

    if (successor) {
      await c.env.DB.prepare(`UPDATE communities SET owner_id = ?, is_abandoned = 0 WHERE id = ?`)
        .bind(successor.user_id, commId)
        .run();
      await c.env.DB.prepare(`UPDATE community_members SET role = 'owner' WHERE community_id = ? AND user_id = ?`)
        .bind(commId, successor.user_id)
        .run();
    } else {
      await c.env.DB.prepare(`UPDATE communities SET is_abandoned = 1 WHERE id = ?`)
        .bind(commId)
        .run();
    }
  }

  return c.json({ left: true });
});

// POST /api/v1/communities/:id/claim (Claim an abandoned community)
communitiesRoutes.post('/:id/claim', requireAuth, async (c) => {
  const commId = c.req.param('id');
  const user = c.get('user')!;
  const comm = await c.env.DB.prepare(
    `SELECT is_abandoned FROM communities WHERE id = ? AND deleted_at IS NULL`
  )
    .bind(commId)
    .first<{ is_abandoned: number }>();

  if (!comm) throw notFound('Comunidad no encontrada');
  if (comm.is_abandoned !== 1) throw conflict('Esta comunidad ya tiene propietario activo');

  await c.env.DB.prepare(`UPDATE communities SET owner_id = ?, is_abandoned = 0, member_count = member_count + 1 WHERE id = ?`)
    .bind(user.id, commId)
    .run();
  await c.env.DB.prepare(
    `INSERT INTO community_members (id, community_id, user_id, role, status)
     VALUES (?, ?, ?, 'owner', 'active')
     ON CONFLICT(community_id, user_id) DO UPDATE SET role = 'owner', status = 'active'`
  )
    .bind(generateId('cm'), commId, user.id)
    .run();

  return c.json({ claimed: true });
});

// GET /api/v1/communities/:id/members
communitiesRoutes.get('/:id/members', async (c) => {
  const commId = c.req.param('id');
  const viewer = c.get('user');
  const canView = await canViewCommunityContent(
    c.env.DB,
    commId,
    viewer?.id ?? null,
    (viewer?.adminRoles.length ?? 0) > 0
  );
  if (!canView) throw forbidden('Esta comunidad es privada');

  const res = await c.env.DB.prepare(
    `SELECT cm.user_id, cm.role, cm.joined_at, u.username, u.display_name, u.avatar_url
     FROM community_members cm
     JOIN users u ON u.id = cm.user_id
     WHERE cm.community_id = ? AND cm.status = 'active'
     ORDER BY CASE cm.role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, cm.joined_at ASC
     LIMIT 100`
  )
    .bind(commId)
    .all();

  return c.json({ members: res.results ?? [] });
});
