import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../../types';
import { badRequest } from '../../shared/errors';
import { generateId } from '../../shared/crypto';
import { requireAuth } from '../../middleware/auth';

const registerTokenSchema = z.object({
  token: z.string().min(20).max(500),
  platform: z.enum(['android', 'ios']),
});

export const notificationsRoutes = new Hono<AppBindings>();

// GET /api/v1/notifications
notificationsRoutes.get('/', requireAuth, async (c) => {
  const user = c.get('user')!;
  const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') || 25)));
  const unreadOnly = c.req.query('unreadOnly') === 'true';

  const res = await c.env.DB.prepare(
    `SELECT id, type, title, body, data_json, is_read, created_at
     FROM notifications
     WHERE user_id = ? ${unreadOnly ? 'AND is_read = 0' : ''}
     ORDER BY created_at DESC
     LIMIT ?`
  )
    .bind(user.id, limit)
    .all<{
      id: string;
      type: string;
      title: string;
      body: string;
      data_json: string;
      is_read: number;
      created_at: string;
    }>();

  const unreadCount = await c.env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND is_read = 0`
  )
    .bind(user.id)
    .first<{ cnt: number }>();

  return c.json({
    unreadCount: unreadCount?.cnt ?? 0,
    notifications: (res.results ?? []).map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      data: JSON.parse(n.data_json || '{}'),
      isRead: n.is_read === 1,
      createdAt: n.created_at,
    })),
  });
});

// POST /api/v1/notifications/:id/read
notificationsRoutes.post('/:id/read', requireAuth, async (c) => {
  const user = c.get('user')!;
  const id = c.req.param('id');
  await c.env.DB.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?`)
    .bind(id, user.id)
    .run();
  return c.json({ success: true });
});

// POST /api/v1/notifications/read-all
notificationsRoutes.post('/read-all', requireAuth, async (c) => {
  const user = c.get('user')!;
  await c.env.DB.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0`)
    .bind(user.id)
    .run();
  return c.json({ success: true });
});

// POST /api/v1/notifications/device-tokens
notificationsRoutes.post('/device-tokens', requireAuth, async (c) => {
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = registerTokenSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest('Token FCM inválido', parsed.error.flatten());
  }

  await c.env.DB.prepare(
    `INSERT INTO device_tokens (id, user_id, token, platform, is_active, updated_at)
     VALUES (?, ?, ?, ?, 1, datetime('now'))
     ON CONFLICT(token) DO UPDATE SET
       user_id = excluded.user_id,
       platform = excluded.platform,
       is_active = 1,
       updated_at = datetime('now')`
  )
    .bind(generateId('tok'), user.id, parsed.data.token, parsed.data.platform)
    .run();

  return c.json({ registered: true });
});

// DELETE /api/v1/notifications/device-tokens/:token
notificationsRoutes.delete('/device-tokens/:token', requireAuth, async (c) => {
  const user = c.get('user')!;
  const token = decodeURIComponent(c.req.param('token'));
  await c.env.DB.prepare(`DELETE FROM device_tokens WHERE token = ? AND user_id = ?`)
    .bind(token, user.id)
    .run();
  return c.json({ deleted: true });
});
