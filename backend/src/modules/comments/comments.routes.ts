import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings, IdentityMode } from '../../types';
import { badRequest, forbidden, notFound } from '../../shared/errors';
import { generateId } from '../../shared/crypto';
import { generateAnonymousAlias, sanitizePublicAuthor } from '../../shared/anonymity';
import { assessContentRisk } from '../../shared/riskAnalyzer';
import { requireAuth } from '../../middleware/auth';
import { rateLimit } from '../../middleware/rateLimit';
import { canViewCommunityContent } from '../communities/communities.routes';
import { dispatchNotification } from '../notifications/notifications.service';

const createCommentSchema = z.object({
  content: z.string().min(1).max(2000),
  parentCommentId: z.string().nullable().optional(),
  identityMode: z.enum(['public', 'pseudonym', 'anonymous']).default('public'),
});

const updateCommentSchema = z.object({
  content: z.string().min(1).max(2000),
});

export const commentsRoutes = new Hono<AppBindings>();

// GET /api/v1/posts/:postId/comments
commentsRoutes.get('/posts/:postId/comments', async (c) => {
  const postId = c.req.param('postId');
  const viewer = c.get('user');
  const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') || 30)));
  const offset = Math.max(0, Number(c.req.query('offset') || 0));

  const post = await c.env.DB.prepare(
    `SELECT id, community_id FROM posts WHERE id = ? AND deleted_at IS NULL`
  )
    .bind(postId)
    .first<{ id: string; community_id: string | null }>();
  if (!post) throw notFound('Publicación no encontrada');

  if (post.community_id) {
    const canView = await canViewCommunityContent(
      c.env.DB,
      post.community_id,
      viewer?.id ?? null,
      (viewer?.adminRoles.length ?? 0) > 0
    );
    if (!canView) throw forbidden('Esta publicación pertenece a una comunidad privada');
  }

  const blockClause = viewer
    ? `AND cm.author_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)`
    : '';
  const bindParams: unknown[] = viewer ? [postId, viewer.id, limit, offset] : [postId, limit, offset];

  const rows = await c.env.DB.prepare(
    `SELECT cm.id, cm.post_id, cm.parent_comment_id, cm.author_id, cm.identity_mode,
            cm.anonymous_alias, cm.content, cm.reaction_count, cm.edited_at, cm.created_at,
            u.username AS author_username, u.display_name AS author_display_name,
            u.pseudonym AS author_pseudonym, u.avatar_url AS author_avatar_url
     FROM comments cm
     LEFT JOIN users u ON u.id = cm.author_id
     WHERE cm.post_id = ? AND cm.deleted_at IS NULL AND cm.moderation_status = 'active'
       ${blockClause}
     ORDER BY cm.created_at ASC
     LIMIT ? OFFSET ?`
  )
    .bind(...bindParams)
    .all<{
      id: string;
      post_id: string;
      parent_comment_id: string | null;
      author_id: string;
      identity_mode: IdentityMode;
      anonymous_alias: string | null;
      content: string;
      reaction_count: number;
      edited_at: string | null;
      created_at: string;
      author_username?: string | null;
      author_display_name?: string | null;
      author_pseudonym?: string | null;
      author_avatar_url?: string | null;
    }>();

  return c.json({
    comments: (rows.results ?? []).map((row) => ({
      id: row.id,
      postId: row.post_id,
      parentCommentId: row.parent_comment_id,
      content: row.content,
      author: sanitizePublicAuthor(row),
      isMine: viewer !== null && viewer.id === row.author_id,
      reactionCount: row.reaction_count,
      editedAt: row.edited_at,
      createdAt: row.created_at,
    })),
    limit,
    offset,
  });
});

// POST /api/v1/posts/:postId/comments
commentsRoutes.post(
  '/posts/:postId/comments',
  requireAuth,
  rateLimit({ keyPrefix: 'create_comment', maxRequests: 25, windowMs: 300_000 }),
  async (c) => {
    const postId = c.req.param('postId');
    const user = c.get('user')!;
    if (user.status === 'muted') throw forbidden('Tu cuenta está silenciada temporalmente');

    const body = await c.req.json().catch(() => null);
    const parsed = createCommentSchema.safeParse(body);
    if (!parsed.success) throw badRequest('Comentario inválido', parsed.error.flatten());

    const post = await c.env.DB.prepare(
      `SELECT id, author_id, community_id FROM posts WHERE id = ? AND deleted_at IS NULL AND moderation_status = 'active'`
    )
      .bind(postId)
      .first<{ id: string; author_id: string; community_id: string | null }>();
    if (!post) throw notFound('Publicación no encontrada');

    if (post.community_id) {
      const canView = await canViewCommunityContent(c.env.DB, post.community_id, user.id);
      if (!canView) throw forbidden('No tienes acceso a esta comunidad privada');
    }

    // Check mutual block with post author
    const blocked = await c.env.DB.prepare(
      `SELECT 1 FROM user_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`
    )
      .bind(post.author_id, user.id, user.id, post.author_id)
      .first();
    if (blocked) throw forbidden('No puedes comentar en esta publicación');

    let parentAuthorId: string | null = null;
    if (parsed.data.parentCommentId) {
      const parent = await c.env.DB.prepare(
        `SELECT author_id FROM comments WHERE id = ? AND post_id = ? AND deleted_at IS NULL`
      )
        .bind(parsed.data.parentCommentId, postId)
        .first<{ author_id: string }>();
      if (!parent) throw notFound('Comentario padre no encontrado');
      parentAuthorId = parent.author_id;
    }

    const risk = assessContentRisk(parsed.data.content);
    if (risk.action === 'block') {
      throw badRequest(risk.reason || 'Comentario bloqueado por riesgo de daño grave');
    }

    const commentId = generateId('cmt');
    const anonymousAlias =
      parsed.data.identityMode === 'anonymous'
        ? await generateAnonymousAlias(c.env.ANON_SALT, postId, user.id)
        : null;

    await c.env.DB.prepare(
      `INSERT INTO comments (id, post_id, parent_comment_id, author_id, identity_mode, anonymous_alias, content, risk_score)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        commentId,
        postId,
        parsed.data.parentCommentId ?? null,
        user.id,
        parsed.data.identityMode,
        anonymousAlias,
        parsed.data.content.trim(),
        risk.score
      )
      .run();

    await c.env.DB.prepare(
      `UPDATE posts SET comment_count = comment_count + 1, unique_interactor_count = unique_interactor_count + 1 WHERE id = ?`
    )
      .bind(postId)
      .run();

    // Notify post author or parent comment author (without exposing anonymous commenter's username!)
    const actorLabel =
      parsed.data.identityMode === 'anonymous'
        ? anonymousAlias || 'Alguien anónimo'
        : parsed.data.identityMode === 'pseudonym'
          ? user.pseudonym || 'Un vecino'
          : `@${user.username}`;

    if (parentAuthorId && parentAuthorId !== user.id) {
      await dispatchNotification(c.env, {
        userId: parentAuthorId,
        type: 'reply',
        title: 'Nueva respuesta a tu comentario',
        body: `${actorLabel} respondió: "${parsed.data.content.slice(0, 70)}"`,
        data: { postId, commentId },
        dedupKey: `reply:${commentId}`,
      });
    } else if (post.author_id !== user.id) {
      await dispatchNotification(c.env, {
        userId: post.author_id,
        type: 'comment',
        title: 'Nuevo comentario en tu publicación',
        body: `${actorLabel} comentó: "${parsed.data.content.slice(0, 70)}"`,
        data: { postId, commentId },
        dedupKey: `comment:${commentId}`,
      });
    }

    const created = await c.env.DB.prepare(
      `SELECT cm.*, u.username AS author_username, u.display_name AS author_display_name,
              u.pseudonym AS author_pseudonym, u.avatar_url AS author_avatar_url
       FROM comments cm LEFT JOIN users u ON u.id = cm.author_id WHERE cm.id = ?`
    )
      .bind(commentId)
      .first<Record<string, unknown>>();

    return c.json(
      {
        comment: {
          id: commentId,
          postId,
          parentCommentId: parsed.data.parentCommentId ?? null,
          content: parsed.data.content.trim(),
          author: sanitizePublicAuthor(created as never),
          isMine: true,
          reactionCount: 0,
          createdAt: created?.created_at,
        },
      },
      201
    );
  }
);

// PATCH /api/v1/comments/:id
commentsRoutes.patch('/comments/:id', requireAuth, async (c) => {
  const commentId = c.req.param('id');
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = updateCommentSchema.safeParse(body);
  if (!parsed.success) throw badRequest('Contenido inválido');

  const row = await c.env.DB.prepare(
    `SELECT author_id FROM comments WHERE id = ? AND deleted_at IS NULL`
  )
    .bind(commentId)
    .first<{ author_id: string }>();
  if (!row) throw notFound('Comentario no encontrado');
  if (row.author_id !== user.id) throw forbidden('Solo el autor puede editar este comentario');

  const risk = assessContentRisk(parsed.data.content);
  if (risk.action === 'block') throw badRequest(risk.reason || 'Contenido bloqueado');

  await c.env.DB.prepare(
    `UPDATE comments SET content = ?, edited_at = datetime('now') WHERE id = ?`
  )
    .bind(parsed.data.content.trim(), commentId)
    .run();

  return c.json({ updated: true });
});

// DELETE /api/v1/comments/:id
commentsRoutes.delete('/comments/:id', requireAuth, async (c) => {
  const commentId = c.req.param('id');
  const user = c.get('user')!;
  const row = await c.env.DB.prepare(
    `SELECT author_id, post_id FROM comments WHERE id = ? AND deleted_at IS NULL`
  )
    .bind(commentId)
    .first<{ author_id: string; post_id: string }>();
  if (!row) throw notFound('Comentario no encontrado');
  if (row.author_id !== user.id && user.adminRoles.length === 0) {
    throw forbidden('No autorizado para eliminar este comentario');
  }

  await c.env.DB.prepare(`UPDATE comments SET deleted_at = datetime('now') WHERE id = ?`)
    .bind(commentId)
    .run();
  await c.env.DB.prepare(`UPDATE posts SET comment_count = MAX(0, comment_count - 1) WHERE id = ?`)
    .bind(row.post_id)
    .run();

  return c.json({ deleted: true });
});
