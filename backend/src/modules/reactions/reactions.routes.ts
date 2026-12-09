import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../../types';
import { badRequest, notFound } from '../../shared/errors';
import { generateId } from '../../shared/crypto';
import { requireAuth } from '../../middleware/auth';
import { dispatchNotification } from '../notifications/notifications.service';

const reactionSchema = z.object({
  targetType: z.enum(['post', 'comment']),
  targetId: z.string().min(1),
  reactionType: z.enum(['upvote', 'downvote', 'like', 'fire', 'laugh', 'support']),
});

export const reactionsRoutes = new Hono<AppBindings>();

// POST /api/v1/reactions (idempotent upsert; avoids duplicates via UNIQUE(user_id, target_type, target_id))
reactionsRoutes.post('/', requireAuth, async (c) => {
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = reactionSchema.safeParse(body);
  if (!parsed.success) throw badRequest('Reacción inválida', parsed.error.flatten());

  const { targetType, targetId, reactionType } = parsed.data;

  // Verify target exists
  let ownerId: string | null = null;
  if (targetType === 'post') {
    const p = await c.env.DB.prepare(
      `SELECT author_id FROM posts WHERE id = ? AND deleted_at IS NULL`
    )
      .bind(targetId)
      .first<{ author_id: string }>();
    if (!p) throw notFound('Publicación no encontrada');
    ownerId = p.author_id;
  } else {
    const cm = await c.env.DB.prepare(
      `SELECT author_id FROM comments WHERE id = ? AND deleted_at IS NULL`
    )
      .bind(targetId)
      .first<{ author_id: string }>();
    if (!cm) throw notFound('Comentario no encontrado');
    ownerId = cm.author_id;
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, reaction_type FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ?`
  )
    .bind(user.id, targetType, targetId)
    .first<{ id: string; reaction_type: string }>();

  if (existing) {
    if (existing.reaction_type === reactionType) {
      return c.json({ reacted: true, reactionType, unchanged: true });
    }
    await c.env.DB.prepare(`UPDATE reactions SET reaction_type = ? WHERE id = ?`)
      .bind(reactionType, existing.id)
      .run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO reactions (id, user_id, target_type, target_id, reaction_type)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(generateId('rxn'), user.id, targetType, targetId, reactionType)
      .run();
  }

  // Recompute accurate counters from DB so they never drift
  if (targetType === 'post') {
    const counts = await c.env.DB.prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN reaction_type IN ('upvote','like','fire','laugh','support') THEN 1 WHEN reaction_type = 'downvote' THEN -1 ELSE 0 END) AS score,
         COUNT(DISTINCT user_id) AS unique_users
       FROM reactions WHERE target_type = 'post' AND target_id = ?`
    )
      .bind(targetId)
      .first<{ total: number; score: number | null; unique_users: number }>();

    await c.env.DB.prepare(
      `UPDATE posts SET reaction_count = ?, upvote_count = ?, unique_interactor_count = ? WHERE id = ?`
    )
      .bind(counts?.total ?? 0, counts?.score ?? 0, counts?.unique_users ?? 0, targetId)
      .run();

    if (!existing && ownerId && ownerId !== user.id && reactionType !== 'downvote') {
      await dispatchNotification(c.env, {
        userId: ownerId,
        type: 'reaction',
        title: 'Nueva reacción',
        body: 'Alguien reaccionó a tu publicación en RUMORA',
        data: { postId: targetId },
        dedupKey: `rxn:post:${targetId}`,
      });
    }

    return c.json({
      reacted: true,
      reactionType,
      reactionCount: counts?.total ?? 0,
      upvoteCount: counts?.score ?? 0,
    });
  } else {
    const counts = await c.env.DB.prepare(
      `SELECT COUNT(*) AS total FROM reactions WHERE target_type = 'comment' AND target_id = ?`
    )
      .bind(targetId)
      .first<{ total: number }>();
    await c.env.DB.prepare(`UPDATE comments SET reaction_count = ? WHERE id = ?`)
      .bind(counts?.total ?? 0, targetId)
      .run();
    return c.json({ reacted: true, reactionType, reactionCount: counts?.total ?? 0 });
  }
});

// DELETE /api/v1/reactions?targetType=post&targetId=...
reactionsRoutes.delete('/', requireAuth, async (c) => {
  const user = c.get('user')!;
  const targetType = c.req.query('targetType');
  const targetId = c.req.query('targetId');
  if (!targetType || !targetId || (targetType !== 'post' && targetType !== 'comment')) {
    throw badRequest('targetType y targetId requeridos');
  }

  await c.env.DB.prepare(
    `DELETE FROM reactions WHERE user_id = ? AND target_type = ? AND target_id = ?`
  )
    .bind(user.id, targetType, targetId)
    .run();

  if (targetType === 'post') {
    const counts = await c.env.DB.prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN reaction_type IN ('upvote','like','fire','laugh','support') THEN 1 WHEN reaction_type = 'downvote' THEN -1 ELSE 0 END) AS score
       FROM reactions WHERE target_type = 'post' AND target_id = ?`
    )
      .bind(targetId)
      .first<{ total: number; score: number | null }>();
    await c.env.DB.prepare(`UPDATE posts SET reaction_count = ?, upvote_count = ? WHERE id = ?`)
      .bind(counts?.total ?? 0, counts?.score ?? 0, targetId)
      .run();
    return c.json({ reacted: false, reactionCount: counts?.total ?? 0, upvoteCount: counts?.score ?? 0 });
  } else {
    const counts = await c.env.DB.prepare(
      `SELECT COUNT(*) AS total FROM reactions WHERE target_type = 'comment' AND target_id = ?`
    )
      .bind(targetId)
      .first<{ total: number }>();
    await c.env.DB.prepare(`UPDATE comments SET reaction_count = ? WHERE id = ?`)
      .bind(counts?.total ?? 0, targetId)
      .run();
    return c.json({ reacted: false, reactionCount: counts?.total ?? 0 });
  }
});
