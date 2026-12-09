import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../../types';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors';
import { generateId } from '../../shared/crypto';
import { requireAuth } from '../../middleware/auth';

const voteSchema = z.object({
  optionId: z.string().min(1),
});

async function getPollWithResults(db: D1Database, pollId: string, viewerId: string | null) {
  const poll = await db.prepare(`SELECT * FROM polls WHERE id = ?`).bind(pollId).first<{
    id: string;
    post_id: string;
    question: string;
    allow_vote_change: number;
    is_closed: number;
    closes_at: string | null;
    total_votes: number;
    created_at: string;
  }>();
  if (!poll) throw notFound('Encuesta no encontrada');

  const options = await db
    .prepare(`SELECT id, label, position, vote_count FROM poll_options WHERE poll_id = ? ORDER BY position ASC`)
    .bind(pollId)
    .all<{ id: string; label: string; position: number; vote_count: number }>();

  let myVoteOptionId: string | null = null;
  if (viewerId) {
    const mv = await db
      .prepare(`SELECT option_id FROM poll_votes WHERE poll_id = ? AND user_id = ?`)
      .bind(pollId, viewerId)
      .first<{ option_id: string }>();
    myVoteOptionId = mv?.option_id ?? null;
  }

  const total = poll.total_votes;
  const isClosed =
    poll.is_closed === 1 || (poll.closes_at ? new Date(poll.closes_at).getTime() <= Date.now() : false);

  return {
    id: poll.id,
    postId: poll.post_id,
    question: poll.question,
    allowVoteChange: poll.allow_vote_change === 1,
    isClosed,
    closesAt: poll.closes_at,
    totalVotes: total,
    myVoteOptionId,
    options: (options.results ?? []).map((o) => ({
      id: o.id,
      label: o.label,
      voteCount: o.vote_count,
      percentage: total > 0 ? Math.round((o.vote_count / total) * 100) : 0,
    })),
  };
}

export const pollsRoutes = new Hono<AppBindings>();

// GET /api/v1/polls/:id
pollsRoutes.get('/:id', async (c) => {
  const pollId = c.req.param('id');
  const viewer = c.get('user');
  const poll = await getPollWithResults(c.env.DB, pollId, viewer?.id ?? null);
  return c.json({ poll });
});

// POST /api/v1/polls/:id/vote
pollsRoutes.post('/:id/vote', requireAuth, async (c) => {
  const pollId = c.req.param('id');
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = voteSchema.safeParse(body);
  if (!parsed.success) throw badRequest('Opción de voto requerida');

  const poll = await c.env.DB.prepare(`SELECT * FROM polls WHERE id = ?`)
    .bind(pollId)
    .first<{ id: string; allow_vote_change: number; is_closed: number; closes_at: string | null }>();
  if (!poll) throw notFound('Encuesta no encontrada');

  const isClosed =
    poll.is_closed === 1 || (poll.closes_at ? new Date(poll.closes_at).getTime() <= Date.now() : false);
  if (isClosed) throw forbidden('Esta encuesta ya está cerrada');

  const option = await c.env.DB.prepare(`SELECT id FROM poll_options WHERE id = ? AND poll_id = ?`)
    .bind(parsed.data.optionId, pollId)
    .first();
  if (!option) throw badRequest('Opción inválida para esta encuesta');

  const existing = await c.env.DB.prepare(
    `SELECT id, option_id FROM poll_votes WHERE poll_id = ? AND user_id = ?`
  )
    .bind(pollId, user.id)
    .first<{ id: string; option_id: string }>();

  if (existing) {
    if (existing.option_id === parsed.data.optionId) {
      const result = await getPollWithResults(c.env.DB, pollId, user.id);
      return c.json({ poll: result });
    }
    if (poll.allow_vote_change !== 1) {
      throw conflict('Esta encuesta no permite cambiar el voto');
    }
    await c.env.DB.prepare(
      `UPDATE poll_votes SET option_id = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(parsed.data.optionId, existing.id)
      .run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO poll_votes (id, poll_id, option_id, user_id) VALUES (?, ?, ?, ?)`
    )
      .bind(generateId('pvt'), pollId, parsed.data.optionId, user.id)
      .run();
  }

  // Recompute exact vote counts from poll_votes to guarantee consistency
  await c.env.DB.prepare(
    `UPDATE poll_options
     SET vote_count = (SELECT COUNT(*) FROM poll_votes pv WHERE pv.option_id = poll_options.id)
     WHERE poll_id = ?`
  )
    .bind(pollId)
    .run();

  await c.env.DB.prepare(
    `UPDATE polls
     SET total_votes = (SELECT COUNT(*) FROM poll_votes WHERE poll_id = ?)
     WHERE id = ?`
  )
    .bind(pollId, pollId)
    .run();

  const updated = await getPollWithResults(c.env.DB, pollId, user.id);
  return c.json({ poll: updated });
});

// POST /api/v1/polls/:id/close
pollsRoutes.post('/:id/close', requireAuth, async (c) => {
  const pollId = c.req.param('id');
  const user = c.get('user')!;
  const row = await c.env.DB.prepare(
    `SELECT p.author_id FROM polls pol JOIN posts p ON p.id = pol.post_id WHERE pol.id = ?`
  )
    .bind(pollId)
    .first<{ author_id: string }>();
  if (!row) throw notFound('Encuesta no encontrada');
  if (row.author_id !== user.id && user.adminRoles.length === 0) {
    throw forbidden('Solo el autor puede cerrar la encuesta');
  }

  await c.env.DB.prepare(`UPDATE polls SET is_closed = 1 WHERE id = ?`).bind(pollId).run();
  const updated = await getPollWithResults(c.env.DB, pollId, user.id);
  return c.json({ poll: updated });
});
