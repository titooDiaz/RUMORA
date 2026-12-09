import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../../types';
import { badRequest, conflict, notFound } from '../../shared/errors';
import { requireAuth } from '../../middleware/auth';

const updateProfileSchema = z.object({
  username: z
    .string()
    .min(3)
    .max(30)
    .regex(/^[a-zA-Z0-9_]+$/, 'Solo letras, números y guion bajo')
    .optional(),
  displayName: z.string().min(1).max(60).optional(),
  pseudonym: z.string().min(2).max(40).nullable().optional(),
  bio: z.string().max(300).optional(),
  avatarUrl: z.string().url().max(500).nullable().optional(),
  municipalityId: z.string().nullable().optional(),
  barrioId: z.string().nullable().optional(),
  universityId: z.string().nullable().optional(),
  profileVisibility: z.enum(['public', 'community_only', 'private']).optional(),
  onboardingCompleted: z.boolean().optional(),
});

const updatePreferencesSchema = z.object({
  notifyComments: z.boolean().optional(),
  notifyReplies: z.boolean().optional(),
  notifyReactions: z.boolean().optional(),
  notifyJoinRequests: z.boolean().optional(),
  notifyJoinAccepted: z.boolean().optional(),
  notifyCommunityActivity: z.boolean().optional(),
  notifyTrends: z.boolean().optional(),
  notifyEvents: z.boolean().optional(),
  quietHoursStart: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  quietHoursEnd: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  interestTags: z.array(z.string().min(1).max(30)).max(20).optional(),
  defaultIdentityMode: z.enum(['public', 'pseudonym', 'anonymous']).optional(),
  allowLocationRecommendations: z.boolean().optional(),
  showUniversityBadge: z.boolean().optional(),
});

export const usersRoutes = new Hono<AppBindings>();

// PATCH /api/v1/users/me
usersRoutes.patch('/me', requireAuth, async (c) => {
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest('Datos de perfil inválidos', parsed.error.flatten());
  }

  const data = parsed.data;
  if (data.username && data.username.toLowerCase() !== user.username.toLowerCase()) {
    const exists = await c.env.DB.prepare(
      `SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?`
    )
      .bind(data.username, user.id)
      .first();
    if (exists) throw conflict('Ese nombre de usuario ya está en uso');
  }

  // Validate referenced locations if provided
  for (const [locId, expectedTypes] of [
    [data.municipalityId, ['municipality']],
    [data.barrioId, ['barrio', 'sector']],
    [data.universityId, ['university']],
  ] as const) {
    if (locId) {
      const loc = await c.env.DB.prepare(`SELECT type FROM locations WHERE id = ? AND is_active = 1`)
        .bind(locId)
        .first<{ type: string }>();
      if (!loc || !expectedTypes.includes(loc.type as never)) {
        throw badRequest(`Ubicación inválida: ${locId}`);
      }
    }
  }

  const updates: string[] = [];
  const params: unknown[] = [];

  if (data.username !== undefined) {
    updates.push('username = ?');
    params.push(data.username);
  }
  if (data.displayName !== undefined) {
    updates.push('display_name = ?');
    params.push(data.displayName);
  }
  if (data.pseudonym !== undefined) {
    updates.push('pseudonym = ?');
    params.push(data.pseudonym);
  }
  if (data.bio !== undefined) {
    updates.push('bio = ?');
    params.push(data.bio);
  }
  if (data.avatarUrl !== undefined) {
    updates.push('avatar_url = ?');
    params.push(data.avatarUrl);
  }
  if (data.municipalityId !== undefined) {
    updates.push('municipality_id = ?');
    params.push(data.municipalityId);
  }
  if (data.barrioId !== undefined) {
    updates.push('barrio_id = ?');
    params.push(data.barrioId);
  }
  if (data.universityId !== undefined) {
    updates.push('university_id = ?');
    params.push(data.universityId);
  }
  if (data.profileVisibility !== undefined) {
    updates.push('profile_visibility = ?');
    params.push(data.profileVisibility);
  }
  if (data.onboardingCompleted !== undefined) {
    updates.push('onboarding_completed = ?');
    params.push(data.onboardingCompleted ? 1 : 0);
  }

  if (updates.length > 0) {
    updates.push(`updated_at = datetime('now')`);
    params.push(user.id);
    await c.env.DB.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...params)
      .run();
  }

  const updated = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.pseudonym, u.avatar_url, u.bio,
            u.municipality_id, u.barrio_id, u.university_id, u.profile_visibility, u.onboarding_completed,
            lm.name AS municipality_name, lb.name AS barrio_name, lu.name AS university_name
     FROM users u
     LEFT JOIN locations lm ON lm.id = u.municipality_id
     LEFT JOIN locations lb ON lb.id = u.barrio_id
     LEFT JOIN locations lu ON lu.id = u.university_id
     WHERE u.id = ?`
  )
    .bind(user.id)
    .first();

  return c.json({ user: updated });
});

// PATCH /api/v1/users/me/preferences
usersRoutes.patch('/me/preferences', requireAuth, async (c) => {
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = updatePreferencesSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest('Preferencias inválidas', parsed.error.flatten());
  }

  await c.env.DB.prepare(`INSERT OR IGNORE INTO user_preferences (user_id) VALUES (?)`)
    .bind(user.id)
    .run();

  const d = parsed.data;
  const fieldMap: Array<[string, unknown]> = [
    ['notify_comments', d.notifyComments !== undefined ? (d.notifyComments ? 1 : 0) : undefined],
    ['notify_replies', d.notifyReplies !== undefined ? (d.notifyReplies ? 1 : 0) : undefined],
    ['notify_reactions', d.notifyReactions !== undefined ? (d.notifyReactions ? 1 : 0) : undefined],
    ['notify_join_requests', d.notifyJoinRequests !== undefined ? (d.notifyJoinRequests ? 1 : 0) : undefined],
    ['notify_join_accepted', d.notifyJoinAccepted !== undefined ? (d.notifyJoinAccepted ? 1 : 0) : undefined],
    ['notify_community_activity', d.notifyCommunityActivity !== undefined ? (d.notifyCommunityActivity ? 1 : 0) : undefined],
    ['notify_trends', d.notifyTrends !== undefined ? (d.notifyTrends ? 1 : 0) : undefined],
    ['notify_events', d.notifyEvents !== undefined ? (d.notifyEvents ? 1 : 0) : undefined],
    ['quiet_hours_start', d.quietHoursStart],
    ['quiet_hours_end', d.quietHoursEnd],
    ['interest_tags_json', d.interestTags !== undefined ? JSON.stringify(d.interestTags.map((t) => t.toLowerCase())) : undefined],
    ['default_identity_mode', d.defaultIdentityMode],
    ['allow_location_recommendations', d.allowLocationRecommendations !== undefined ? (d.allowLocationRecommendations ? 1 : 0) : undefined],
    ['show_university_badge', d.showUniversityBadge !== undefined ? (d.showUniversityBadge ? 1 : 0) : undefined],
  ];

  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [col, val] of fieldMap) {
    if (val !== undefined) {
      sets.push(`${col} = ?`);
      params.push(val);
    }
  }

  if (sets.length > 0) {
    sets.push(`updated_at = datetime('now')`);
    params.push(user.id);
    await c.env.DB.prepare(`UPDATE user_preferences SET ${sets.join(', ')} WHERE user_id = ?`)
      .bind(...params)
      .run();
  }

  const prefs = await c.env.DB.prepare(`SELECT * FROM user_preferences WHERE user_id = ?`)
    .bind(user.id)
    .first();

  return c.json({ preferences: prefs });
});

// GET /api/v1/users/search?q=...
usersRoutes.get('/search', async (c) => {
  const q = (c.req.query('q') || '').trim();
  const limit = Math.min(25, Math.max(1, Number(c.req.query('limit') || 15)));
  if (q.length < 2) return c.json({ users: [] });

  const viewer = c.get('user');
  const pattern = `%${q}%`;
  const rows = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.avatar_url, u.bio,
            lm.name AS municipality_name, lu.name AS university_name
     FROM users u
     LEFT JOIN locations lm ON lm.id = u.municipality_id
     LEFT JOIN locations lu ON lu.id = u.university_id
     WHERE u.deleted_at IS NULL AND u.status = 'active'
       AND u.profile_visibility != 'private'
       AND (u.username LIKE ? OR u.display_name LIKE ?)
       AND (? IS NULL OR u.id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?))
     ORDER BY u.username ASC
     LIMIT ?`
  )
    .bind(pattern, pattern, viewer?.id ?? null, viewer?.id ?? null, limit)
    .all();

  return c.json({ users: rows.results ?? [] });
});

// GET /api/v1/users/:username
usersRoutes.get('/:username', async (c) => {
  const username = c.req.param('username');
  const viewer = c.get('user');

  const profile = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.avatar_url, u.bio,
            u.municipality_id, u.barrio_id, u.university_id, u.profile_visibility, u.created_at,
            lm.name AS municipality_name, lb.name AS barrio_name, lu.name AS university_name
     FROM users u
     LEFT JOIN locations lm ON lm.id = u.municipality_id
     LEFT JOIN locations lb ON lb.id = u.barrio_id
     LEFT JOIN locations lu ON lu.id = u.university_id
     WHERE LOWER(u.username) = LOWER(?) AND u.deleted_at IS NULL AND u.status != 'deleted'`
  )
    .bind(username)
    .first<Record<string, unknown>>();

  if (!profile) throw notFound('Usuario no encontrado');

  const isSelf = viewer?.id === profile.id;
  if (profile.profile_visibility === 'private' && !isSelf) {
    return c.json({
      user: {
        id: profile.id,
        username: profile.username,
        display_name: profile.display_name,
        avatar_url: profile.avatar_url,
        profile_visibility: 'private',
        isPrivate: true,
      },
      stats: { publicPosts: 0, followers: 0, following: 0 },
    });
  }

  // Only count PUBLIC posts on profile (never leak count of anonymous posts!)
  const stats = await c.env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM posts WHERE author_id = ? AND identity_mode = 'public' AND deleted_at IS NULL AND moderation_status = 'active') AS publicPosts,
       (SELECT COUNT(*) FROM follows WHERE target_type = 'user' AND target_id = ?) AS followers,
       (SELECT COUNT(*) FROM follows WHERE follower_id = ? AND target_type = 'user') AS following`
  )
    .bind(profile.id, profile.id, profile.id)
    .first();

  let isFollowing = false;
  let isBlocked = false;
  if (viewer && !isSelf) {
    const f = await c.env.DB.prepare(
      `SELECT 1 FROM follows WHERE follower_id = ? AND target_type = 'user' AND target_id = ?`
    )
      .bind(viewer.id, profile.id)
      .first();
    const b = await c.env.DB.prepare(
      `SELECT 1 FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?`
    )
      .bind(viewer.id, profile.id)
      .first();
    isFollowing = Boolean(f);
    isBlocked = Boolean(b);
  }

  return c.json({
    user: profile,
    stats,
    isFollowing,
    isBlocked,
  });
});

// POST /api/v1/users/:userId/follow & DELETE
usersRoutes.post('/:userId/follow', requireAuth, async (c) => {
  const me = c.get('user')!;
  const targetId = c.req.param('userId');
  if (me.id === targetId) throw badRequest('No puedes seguirte a ti mismo');

  const target = await c.env.DB.prepare(`SELECT id FROM users WHERE id = ? AND deleted_at IS NULL`)
    .bind(targetId)
    .first();
  if (!target) throw notFound('Usuario no encontrado');

  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO follows (follower_id, target_type, target_id) VALUES (?, 'user', ?)`
  )
    .bind(me.id, targetId)
    .run();

  return c.json({ following: true });
});

usersRoutes.delete('/:userId/follow', requireAuth, async (c) => {
  const me = c.get('user')!;
  const targetId = c.req.param('userId');
  await c.env.DB.prepare(
    `DELETE FROM follows WHERE follower_id = ? AND target_type = 'user' AND target_id = ?`
  )
    .bind(me.id, targetId)
    .run();
  return c.json({ following: false });
});

// POST /api/v1/users/:userId/block & DELETE & GET /blocks
usersRoutes.get('/me/blocks', requireAuth, async (c) => {
  const me = c.get('user')!;
  const res = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.avatar_url, b.created_at
     FROM user_blocks b
     JOIN users u ON u.id = b.blocked_id
     WHERE b.blocker_id = ?
     ORDER BY b.created_at DESC`
  )
    .bind(me.id)
    .all();
  return c.json({ blocks: res.results ?? [] });
});

usersRoutes.post('/:userId/block', requireAuth, async (c) => {
  const me = c.get('user')!;
  const targetId = c.req.param('userId');
  if (me.id === targetId) throw badRequest('No puedes bloquearte a ti mismo');

  await c.env.DB.prepare(`INSERT OR IGNORE INTO user_blocks (blocker_id, blocked_id) VALUES (?, ?)`)
    .bind(me.id, targetId)
    .run();
  // Automatically unfollow on block
  await c.env.DB.prepare(
    `DELETE FROM follows WHERE (follower_id = ? AND target_id = ?) OR (follower_id = ? AND target_id = ?)`
  )
    .bind(me.id, targetId, targetId, me.id)
    .run();

  return c.json({ blocked: true });
});

usersRoutes.delete('/:userId/block', requireAuth, async (c) => {
  const me = c.get('user')!;
  const targetId = c.req.param('userId');
  await c.env.DB.prepare(`DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?`)
    .bind(me.id, targetId)
    .run();
  return c.json({ blocked: false });
});
