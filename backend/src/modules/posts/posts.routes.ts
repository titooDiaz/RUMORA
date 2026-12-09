import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings, IdentityMode, PostType } from '../../types';
import { badRequest, forbidden, notFound } from '../../shared/errors';
import { generateId, slugify } from '../../shared/crypto';
import { generateAnonymousAlias, sanitizePublicAuthor } from '../../shared/anonymity';
import { assessContentRisk } from '../../shared/riskAnalyzer';
import { validateAndSanitizeImage } from '../../shared/media';
import { requireAuth } from '../../middleware/auth';
import { rateLimit } from '../../middleware/rateLimit';
import { incrementQuota } from '../../middleware/quota';
import { canViewCommunityContent, getCommunityMembership } from '../communities/communities.routes';
import { recordAnalyticsEvent } from '../../shared/audit';

export const POST_TYPES = [
  'chisme',
  'confesion',
  'opinion',
  'pregunta',
  'historia',
  'meme',
  'experiencia',
  'recomendacion',
  'evento',
] as const;

const createPostSchema = z.object({
  postType: z.enum(POST_TYPES),
  identityMode: z.enum(['public', 'pseudonym', 'anonymous']).default('public'),
  title: z.string().max(140).nullable().optional(),
  content: z.string().min(3).max(4000),
  communityId: z.string().nullable().optional(),
  municipalityId: z.string().nullable().optional(),
  barrioId: z.string().nullable().optional(),
  universityId: z.string().nullable().optional(),
  tags: z.array(z.string().min(1).max(32)).max(6).default([]),
  eventAt: z.string().nullable().optional(),
  poll: z
    .object({
      question: z.string().min(4).max(200),
      options: z.array(z.string().min(1).max(80)).min(2).max(6),
      allowVoteChange: z.boolean().default(true),
      closesAt: z.string().nullable().optional(),
    })
    .optional(),
});

const updatePostSchema = z.object({
  title: z.string().max(140).nullable().optional(),
  content: z.string().min(3).max(4000).optional(),
  tags: z.array(z.string().min(1).max(32)).max(6).optional(),
});

export interface RawPostRow {
  id: string;
  author_id: string;
  identity_mode: IdentityMode;
  anonymous_alias: string | null;
  post_type: PostType;
  title: string | null;
  content: string;
  community_id: string | null;
  municipality_id: string | null;
  barrio_id: string | null;
  university_id: string | null;
  reaction_count: number;
  upvote_count: number;
  comment_count: number;
  unique_interactor_count: number;
  moderation_status: string;
  event_at: string | null;
  edited_at: string | null;
  created_at: string;
  author_username?: string | null;
  author_display_name?: string | null;
  author_pseudonym?: string | null;
  author_avatar_url?: string | null;
  community_name?: string | null;
  community_slug?: string | null;
  municipality_name?: string | null;
  barrio_name?: string | null;
  university_name?: string | null;
}

export async function hydratePostsForViewer(
  db: D1Database,
  rows: RawPostRow[],
  viewerId: string | null
) {
  if (rows.length === 0) return [];
  const postIds = rows.map((r) => r.id);
  const placeholders = postIds.map(() => '?').join(',');

  // Tags
  const tagsRes = await db
    .prepare(
      `SELECT pt.post_id, t.name, t.slug
       FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
       WHERE pt.post_id IN (${placeholders})`
    )
    .bind(...postIds)
    .all<{ post_id: string; name: string; slug: string }>();
  const tagsByPost = new Map<string, Array<{ name: string; slug: string }>>();
  for (const t of tagsRes.results ?? []) {
    const arr = tagsByPost.get(t.post_id) ?? [];
    arr.push({ name: t.name, slug: t.slug });
    tagsByPost.set(t.post_id, arr);
  }

  // Media
  const mediaRes = await db
    .prepare(
      `SELECT id, post_id, storage_key, mime_type, size_bytes, width, height
       FROM post_media WHERE post_id IN (${placeholders}) ORDER BY position ASC`
    )
    .bind(...postIds)
    .all<{
      id: string;
      post_id: string;
      storage_key: string;
      mime_type: string;
      size_bytes: number;
      width: number | null;
      height: number | null;
    }>();
  const mediaByPost = new Map<string, Array<Record<string, unknown>>>();
  for (const m of mediaRes.results ?? []) {
    const arr = mediaByPost.get(m.post_id) ?? [];
    arr.push({
      id: m.id,
      url: `/api/v1/posts/media/${encodeURIComponent(m.storage_key)}`,
      mimeType: m.mime_type,
      sizeBytes: m.size_bytes,
      width: m.width,
      height: m.height,
    });
    mediaByPost.set(m.post_id, arr);
  }

  // Polls
  const pollsRes = await db
    .prepare(`SELECT * FROM polls WHERE post_id IN (${placeholders})`)
    .bind(...postIds)
    .all<{
      id: string;
      post_id: string;
      question: string;
      allow_vote_change: number;
      is_closed: number;
      closes_at: string | null;
      total_votes: number;
    }>();
  const pollByPost = new Map<string, Record<string, unknown>>();
  for (const poll of pollsRes.results ?? []) {
    const optionsRes = await db
      .prepare(`SELECT id, label, position, vote_count FROM poll_options WHERE poll_id = ? ORDER BY position ASC`)
      .bind(poll.id)
      .all<{ id: string; label: string; position: number; vote_count: number }>();

    let myVoteOptionId: string | null = null;
    if (viewerId) {
      const mv = await db
        .prepare(`SELECT option_id FROM poll_votes WHERE poll_id = ? AND user_id = ?`)
        .bind(poll.id, viewerId)
        .first<{ option_id: string }>();
      myVoteOptionId = mv?.option_id ?? null;
    }

    const total = poll.total_votes;
    pollByPost.set(poll.post_id, {
      id: poll.id,
      question: poll.question,
      allowVoteChange: poll.allow_vote_change === 1,
      isClosed: poll.is_closed === 1 || (poll.closes_at ? new Date(poll.closes_at).getTime() <= Date.now() : false),
      closesAt: poll.closes_at,
      totalVotes: total,
      myVoteOptionId,
      options: (optionsRes.results ?? []).map((o) => ({
        id: o.id,
        label: o.label,
        voteCount: o.vote_count,
        percentage: total > 0 ? Math.round((o.vote_count / total) * 100) : 0,
      })),
    });
  }

  // Viewer reactions
  const myReactions = new Map<string, string>();
  if (viewerId) {
    const rxRes = await db
      .prepare(
        `SELECT target_id, reaction_type FROM reactions
         WHERE user_id = ? AND target_type = 'post' AND target_id IN (${placeholders})`
      )
      .bind(viewerId, ...postIds)
      .all<{ target_id: string; reaction_type: string }>();
    for (const r of rxRes.results ?? []) {
      myReactions.set(r.target_id, r.reaction_type);
    }
  }

  return rows.map((row) => ({
    id: row.id,
    postType: row.post_type,
    title: row.title,
    content: row.content,
    author: sanitizePublicAuthor(row),
    isMine: viewerId !== null && viewerId === row.author_id,
    community: row.community_id
      ? { id: row.community_id, name: row.community_name ?? null, slug: row.community_slug ?? null }
      : null,
    location: {
      municipalityId: row.municipality_id,
      municipalityName: row.municipality_name ?? null,
      barrioId: row.barrio_id,
      barrioName: row.barrio_name ?? null,
      universityId: row.university_id,
      universityName: row.university_name ?? null,
    },
    reactionCount: row.reaction_count,
    upvoteCount: row.upvote_count,
    commentCount: row.comment_count,
    myReaction: myReactions.get(row.id) ?? null,
    tags: tagsByPost.get(row.id) ?? [],
    media: mediaByPost.get(row.id) ?? [],
    poll: pollByPost.get(row.id) ?? null,
    eventAt: row.event_at,
    editedAt: row.edited_at,
    createdAt: row.created_at,
  }));
}

export const postsRoutes = new Hono<AppBindings>();

// POST /api/v1/posts
postsRoutes.post(
  '/',
  requireAuth,
  rateLimit({ keyPrefix: 'create_post', maxRequests: 10, windowMs: 300_000 }),
  async (c) => {
    const user = c.get('user')!;
    if (user.status === 'muted') {
      throw forbidden('Tu cuenta está silenciada temporalmente y no puede publicar');
    }

    const body = await c.req.json().catch(() => null);
    const parsed = createPostSchema.safeParse(body);
    if (!parsed.success) {
      throw badRequest('Datos de publicación inválidos', parsed.error.flatten());
    }

    const d = parsed.data;

    // Check community membership & permissions if posting inside a community
    if (d.communityId) {
      const comm = await c.env.DB.prepare(
        `SELECT id, visibility FROM communities WHERE id = ? AND deleted_at IS NULL`
      )
        .bind(d.communityId)
        .first<{ id: string; visibility: string }>();
      if (!comm) throw notFound('Comunidad no encontrada');

      const mem = await getCommunityMembership(c.env.DB, d.communityId, user.id);
      if (mem?.status === 'banned') {
        throw forbidden('No puedes publicar en esta comunidad');
      }
      if (comm.visibility === 'private' && mem?.status !== 'active') {
        throw forbidden('Debes ser miembro aprobado para publicar en esta comunidad privada');
      }
    }

    // Context-aware harm risk assessment (allows humor/slang/opinions, blocks severe harm)
    const combinedText = `${d.title ?? ''} ${d.content}`;
    const risk = assessContentRisk(combinedText);
    if (risk.action === 'block') {
      throw badRequest(risk.reason || 'Contenido bloqueado por seguridad', { flags: risk.flags });
    }

    // Default approximate location from user profile if omitted
    const userLoc = await c.env.DB.prepare(
      `SELECT municipality_id, barrio_id, university_id FROM users WHERE id = ?`
    )
      .bind(user.id)
      .first<{ municipality_id: string | null; barrio_id: string | null; university_id: string | null }>();

    const postId = generateId('pst');
    const anonymousAlias =
      d.identityMode === 'anonymous'
        ? await generateAnonymousAlias(c.env.ANON_SALT, postId, user.id)
        : null;

    const moderationStatus = risk.action === 'needs_review' ? 'needs_review' : 'active';

    await c.env.DB.prepare(
      `INSERT INTO posts
         (id, author_id, identity_mode, anonymous_alias, post_type, title, content,
          community_id, municipality_id, barrio_id, university_id, risk_score, moderation_status, event_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        postId,
        user.id,
        d.identityMode,
        anonymousAlias,
        d.postType,
        d.title?.trim() ?? null,
        d.content.trim(),
        d.communityId ?? null,
        d.municipalityId ?? userLoc?.municipality_id ?? 'loc_bucaramanga',
        d.barrioId ?? userLoc?.barrio_id ?? null,
        d.universityId ?? userLoc?.university_id ?? null,
        risk.score,
        moderationStatus,
        d.eventAt ?? null
      )
      .run();

    // Auto-create report in global review queue if flagged needs_review
    if (risk.action === 'needs_review') {
      await c.env.DB.prepare(
        `INSERT INTO reports (id, reporter_id, target_type, target_id, community_id, category, details, auto_risk_score, scope, status)
         VALUES (?, ?, 'post', ?, ?, 'personal_data', ?, ?, 'global', 'open')`
      )
        .bind(
          generateId('rep'),
          user.id,
          postId,
          d.communityId ?? null,
          `Detección automática contextual: ${risk.flags.join(', ')}`,
          risk.score
        )
        .run();
    }

    if (d.communityId) {
      await c.env.DB.prepare(`UPDATE communities SET post_count = post_count + 1 WHERE id = ?`)
        .bind(d.communityId)
        .run();
    }

    // Attach tags
    for (const rawTag of d.tags) {
      const cleanName = rawTag.replace(/^#/, '').trim();
      const tagSlug = slugify(cleanName);
      if (!tagSlug) continue;
      let tagRow = await c.env.DB.prepare(`SELECT id FROM tags WHERE slug = ?`)
        .bind(tagSlug)
        .first<{ id: string }>();
      if (!tagRow) {
        const tagId = generateId('tag');
        await c.env.DB.prepare(`INSERT INTO tags (id, name, slug, usage_count) VALUES (?, ?, ?, 1)`)
          .bind(tagId, cleanName, tagSlug)
          .run();
        tagRow = { id: tagId };
      } else {
        await c.env.DB.prepare(`UPDATE tags SET usage_count = usage_count + 1 WHERE id = ?`)
          .bind(tagRow.id)
          .run();
      }
      await c.env.DB.prepare(`INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)`)
        .bind(postId, tagRow.id)
        .run();
    }

    // Attach optional poll
    if (d.poll) {
      const pollId = generateId('pol');
      await c.env.DB.prepare(
        `INSERT INTO polls (id, post_id, question, allow_vote_change, closes_at)
         VALUES (?, ?, ?, ?, ?)`
      )
        .bind(
          pollId,
          postId,
          d.poll.question.trim(),
          d.poll.allowVoteChange ? 1 : 0,
          d.poll.closesAt ?? null
        )
        .run();

      for (let i = 0; i < d.poll.options.length; i++) {
        await c.env.DB.prepare(
          `INSERT INTO poll_options (id, poll_id, label, position) VALUES (?, ?, ?, ?)`
        )
          .bind(generateId('opt'), pollId, d.poll.options[i]!.trim(), i)
          .run();
      }
    }

    await incrementQuota(c.env.DB, 'd1_writes_daily', 3);
    await recordAnalyticsEvent(c.env, {
      eventType: 'post_created',
      userId: user.id,
      approxLocationId: d.barrioId ?? d.municipalityId ?? userLoc?.barrio_id ?? 'loc_bucaramanga',
      entityType: 'post',
      entityId: postId,
    });

    const createdRow = await c.env.DB.prepare(
      `SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
              u.pseudonym AS author_pseudonym, u.avatar_url AS author_avatar_url,
              c.name AS community_name, c.slug AS community_slug,
              lm.name AS municipality_name, lb.name AS barrio_name, lu.name AS university_name
       FROM posts p
       LEFT JOIN users u ON u.id = p.author_id
       LEFT JOIN communities c ON c.id = p.community_id
       LEFT JOIN locations lm ON lm.id = p.municipality_id
       LEFT JOIN locations lb ON lb.id = p.barrio_id
       LEFT JOIN locations lu ON lu.id = p.university_id
       WHERE p.id = ?`
    )
      .bind(postId)
      .first<RawPostRow>();

    const [hydrated] = await hydratePostsForViewer(c.env.DB, createdRow ? [createdRow] : [], user.id);
    return c.json({ post: hydrated, moderationStatus }, 201);
  }
);

// GET /api/v1/posts (list with filters & pagination, respects private communities & blocks)
postsRoutes.get('/', async (c) => {
  const viewer = c.get('user');
  const communityId = c.req.query('communityId');
  const postType = c.req.query('postType');
  const username = c.req.query('username');
  const limit = Math.min(30, Math.max(1, Number(c.req.query('limit') || 20)));
  const offset = Math.max(0, Number(c.req.query('offset') || 0));

  if (communityId) {
    const canView = await canViewCommunityContent(
      c.env.DB,
      communityId,
      viewer?.id ?? null,
      (viewer?.adminRoles.length ?? 0) > 0
    );
    if (!canView) throw forbidden('Esta comunidad es privada');
  }

  const clauses = [`p.deleted_at IS NULL`, `p.moderation_status = 'active'`];
  const params: unknown[] = [];

  if (communityId) {
    clauses.push('p.community_id = ?');
    params.push(communityId);
  } else {
    // Exclude private community posts unless viewer is an active member
    clauses.push(
      `(p.community_id IS NULL OR c.visibility = 'public' OR (? IS NOT NULL AND EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = p.community_id AND cm.user_id = ? AND cm.status = 'active')))`
    );
    params.push(viewer?.id ?? null, viewer?.id ?? null);
  }

  if (postType) {
    clauses.push('p.post_type = ?');
    params.push(postType);
  }

  if (username) {
    // CRITICAL ANONYMITY RULE: filtering by username ONLY returns public posts!
    clauses.push(`LOWER(u.username) = LOWER(?) AND p.identity_mode = 'public'`);
    params.push(username);
  }

  if (viewer) {
    clauses.push(`p.author_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)`);
    params.push(viewer.id);
  }

  const rows = await c.env.DB.prepare(
    `SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
            u.pseudonym AS author_pseudonym, u.avatar_url AS author_avatar_url,
            c.name AS community_name, c.slug AS community_slug,
            lm.name AS municipality_name, lb.name AS barrio_name, lu.name AS university_name
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     LEFT JOIN communities c ON c.id = p.community_id
     LEFT JOIN locations lm ON lm.id = p.municipality_id
     LEFT JOIN locations lb ON lb.id = p.barrio_id
     LEFT JOIN locations lu ON lu.id = p.university_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY p.created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...params, limit, offset)
    .all<RawPostRow>();

  const posts = await hydratePostsForViewer(c.env.DB, rows.results ?? [], viewer?.id ?? null);
  return c.json({ posts, limit, offset });
});

// GET /api/v1/posts/:id
postsRoutes.get('/:id', async (c) => {
  const postId = c.req.param('id');
  const viewer = c.get('user');

  const row = await c.env.DB.prepare(
    `SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
            u.pseudonym AS author_pseudonym, u.avatar_url AS author_avatar_url,
            c.name AS community_name, c.slug AS community_slug,
            lm.name AS municipality_name, lb.name AS barrio_name, lu.name AS university_name
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     LEFT JOIN communities c ON c.id = p.community_id
     LEFT JOIN locations lm ON lm.id = p.municipality_id
     LEFT JOIN locations lb ON lb.id = p.barrio_id
     LEFT JOIN locations lu ON lu.id = p.university_id
     WHERE p.id = ? AND p.deleted_at IS NULL`
  )
    .bind(postId)
    .first<RawPostRow>();

  if (!row) throw notFound('Publicación no encontrada');
  if (row.moderation_status !== 'active' && viewer?.id !== row.author_id && (viewer?.adminRoles.length ?? 0) === 0) {
    throw notFound('Publicación no disponible');
  }

  if (row.community_id) {
    const canView = await canViewCommunityContent(
      c.env.DB,
      row.community_id,
      viewer?.id ?? null,
      (viewer?.adminRoles.length ?? 0) > 0
    );
    if (!canView) throw forbidden('Esta publicación pertenece a una comunidad privada');
  }

  const [post] = await hydratePostsForViewer(c.env.DB, [row], viewer?.id ?? null);
  return c.json({ post });
});

// PATCH /api/v1/posts/:id
postsRoutes.patch('/:id', requireAuth, async (c) => {
  const postId = c.req.param('id');
  const user = c.get('user')!;
  const existing = await c.env.DB.prepare(
    `SELECT author_id FROM posts WHERE id = ? AND deleted_at IS NULL`
  )
    .bind(postId)
    .first<{ author_id: string }>();

  if (!existing) throw notFound('Publicación no encontrada');
  if (existing.author_id !== user.id) throw forbidden('Solo el autor puede editar esta publicación');

  const body = await c.req.json().catch(() => null);
  const parsed = updatePostSchema.safeParse(body);
  if (!parsed.success) throw badRequest('Datos inválidos', parsed.error.flatten());

  const d = parsed.data;
  if (d.content !== undefined || d.title !== undefined) {
    const risk = assessContentRisk(`${d.title ?? ''} ${d.content ?? ''}`);
    if (risk.action === 'block') throw badRequest(risk.reason || 'Contenido no permitido');
  }

  const sets: string[] = [`edited_at = datetime('now')`];
  const params: unknown[] = [];
  if (d.title !== undefined) {
    sets.push('title = ?');
    params.push(d.title);
  }
  if (d.content !== undefined) {
    sets.push('content = ?');
    params.push(d.content.trim());
  }
  params.push(postId);

  await c.env.DB.prepare(`UPDATE posts SET ${sets.join(', ')} WHERE id = ?`)
    .bind(...params)
    .run();

  return c.json({ updated: true });
});

// DELETE /api/v1/posts/:id
postsRoutes.delete('/:id', requireAuth, async (c) => {
  const postId = c.req.param('id');
  const user = c.get('user')!;
  const existing = await c.env.DB.prepare(
    `SELECT author_id, community_id FROM posts WHERE id = ? AND deleted_at IS NULL`
  )
    .bind(postId)
    .first<{ author_id: string; community_id: string | null }>();

  if (!existing) throw notFound('Publicación no encontrada');

  let allowed = existing.author_id === user.id || user.adminRoles.includes('super_admin') || user.adminRoles.includes('global_moderator');
  if (!allowed && existing.community_id) {
    const mem = await getCommunityMembership(c.env.DB, existing.community_id, user.id);
    if (mem?.status === 'active' && (mem.role === 'owner' || mem.role === 'moderator')) {
      allowed = true;
    }
  }
  if (!allowed) throw forbidden('No tienes permisos para eliminar esta publicación');

  await c.env.DB.prepare(`UPDATE posts SET deleted_at = datetime('now') WHERE id = ?`)
    .bind(postId)
    .run();

  if (existing.community_id) {
    await c.env.DB.prepare(`UPDATE communities SET post_count = MAX(0, post_count - 1) WHERE id = ?`)
      .bind(existing.community_id)
      .run();
  }

  return c.json({ deleted: true });
});

// POST /api/v1/posts/:id/media (Upload image to R2 with magic bytes check, EXIF strip, quota guard)
postsRoutes.post(
  '/:id/media',
  requireAuth,
  rateLimit({ keyPrefix: 'upload_media', maxRequests: 15, windowMs: 3600_000 }),
  async (c) => {
    const postId = c.req.param('id');
    const user = c.get('user')!;

    if (c.env.MEDIA_STORAGE_MODE === 'disabled' || !c.env.MEDIA) {
      throw badRequest(
        'La carga de imágenes está pausada temporalmente para proteger la cuota gratuita de almacenamiento.'
      );
    }

    const post = await c.env.DB.prepare(`SELECT author_id FROM posts WHERE id = ? AND deleted_at IS NULL`)
      .bind(postId)
      .first<{ author_id: string }>();
    if (!post) throw notFound('Publicación no encontrada');
    if (post.author_id !== user.id) throw forbidden('Solo el autor puede adjuntar imágenes');

    const countRow = await c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM post_media WHERE post_id = ?`)
      .bind(postId)
      .first<{ cnt: number }>();
    if ((countRow?.cnt ?? 0) >= 4) {
      throw badRequest('Máximo 4 imágenes por publicación');
    }

    const arrayBuf = await c.req.arrayBuffer();
    const { bytes, mimeType, ext } = validateAndSanitizeImage(arrayBuf);

    // Check internal R2 budget guard
    const quotaBytes = await incrementQuota(c.env.DB, 'r2_storage_bytes_monthly', bytes.byteLength);
    if (quotaBytes.status === 'blocked') {
      throw badRequest('Cuota mensual interna de imágenes alcanzada para proteger el presupuesto 0 COP.');
    }
    await incrementQuota(c.env.DB, 'r2_class_a_monthly', 1);

    const mediaId = generateId('med');
    const storageKey = `posts/${postId}/${mediaId}.${ext}`;

    await c.env.MEDIA.put(storageKey, bytes, {
      httpMetadata: {
        contentType: mimeType,
        cacheControl: 'public, max-age=604800, immutable',
      },
    });

    await c.env.DB.prepare(
      `INSERT INTO post_media (id, post_id, storage_key, mime_type, size_bytes, exif_stripped, position)
       VALUES (?, ?, ?, ?, ?, 1, ?)`
    )
      .bind(mediaId, postId, storageKey, mimeType, bytes.byteLength, countRow?.cnt ?? 0)
      .run();

    return c.json(
      {
        media: {
          id: mediaId,
          url: `/api/v1/posts/media/${encodeURIComponent(storageKey)}`,
          mimeType,
          sizeBytes: bytes.byteLength,
          exifStripped: true,
        },
      },
      201
    );
  }
);

// GET /api/v1/posts/media/:key
postsRoutes.get('/media/:key{.+}', async (c) => {
  if (!c.env.MEDIA) throw notFound('Almacenamiento multimedia no habilitado');
  const key = decodeURIComponent(c.req.param('key'));
  if (key.includes('..') || !key.startsWith('posts/')) {
    throw forbidden('Ruta de archivo inválida');
  }
  const obj = await c.env.MEDIA.get(key);
  if (!obj) throw notFound('Imagen no encontrada');

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('Cache-Control', 'public, max-age=604800, immutable');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(obj.body, { headers });
});
