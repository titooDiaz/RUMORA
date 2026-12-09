import type { Env } from '../../types';
import { generateId } from '../../shared/crypto';
import { sendFcmNotifications } from '../../shared/fcm';

export type NotificationType =
  | 'comment'
  | 'reply'
  | 'reaction'
  | 'join_request'
  | 'join_accepted'
  | 'community_activity'
  | 'trend'
  | 'event'
  | 'moderation'
  | 'system';

const PREF_COLUMN_MAP: Partial<Record<NotificationType, string>> = {
  comment: 'notify_comments',
  reply: 'notify_replies',
  reaction: 'notify_reactions',
  join_request: 'notify_join_requests',
  join_accepted: 'notify_join_accepted',
  community_activity: 'notify_community_activity',
  trend: 'notify_trends',
  event: 'notify_events',
};

export async function dispatchNotification(
  env: Env,
  params: {
    userId: string;
    type: NotificationType;
    title: string;
    body: string;
    data?: Record<string, string>;
    dedupKey?: string;
    silent?: boolean;
  }
): Promise<{ delivered: boolean; reason?: string }> {
  // 1. Respect user notification preferences (moderation/system always allowed)
  const prefCol = PREF_COLUMN_MAP[params.type];
  if (prefCol) {
    const pref = await env.DB.prepare(`SELECT ${prefCol} AS enabled FROM user_preferences WHERE user_id = ?`)
      .bind(params.userId)
      .first<{ enabled: number }>();
    if (pref && pref.enabled === 0) {
      return { delivered: false, reason: 'disabled_by_user_preference' };
    }
  }

  // 2. Deduplication window (prevent duplicate spam for same event in 15 minutes)
  if (params.dedupKey) {
    const existing = await env.DB.prepare(
      `SELECT id FROM notifications
       WHERE user_id = ? AND dedup_key = ? AND created_at >= datetime('now', '-15 minutes')`
    )
      .bind(params.userId, params.dedupKey)
      .first();
    if (existing) {
      return { delivered: false, reason: 'deduplicated' };
    }
  }

  // 3. Frequency throttling (max 25 non-moderation notifications per user per hour)
  if (params.type !== 'moderation' && params.type !== 'system') {
    const recentCount = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM notifications
       WHERE user_id = ? AND created_at >= datetime('now', '-1 hour')`
    )
      .bind(params.userId)
      .first<{ cnt: number }>();
    if ((recentCount?.cnt ?? 0) >= 25) {
      return { delivered: false, reason: 'frequency_throttled' };
    }
  }

  // 4. Persist in-app notification
  const notifId = generateId('ntf');
  await env.DB.prepare(
    `INSERT INTO notifications (id, user_id, type, title, body, data_json, dedup_key)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      notifId,
      params.userId,
      params.type,
      params.title,
      params.body,
      JSON.stringify(params.data ?? {}),
      params.dedupKey ?? null
    )
    .run();

  // 5. Send FCM push to active Android/iOS tokens and deactivate invalid tokens
  const tokenRows = await env.DB.prepare(
    `SELECT token FROM device_tokens WHERE user_id = ? AND is_active = 1`
  )
    .bind(params.userId)
    .all<{ token: string }>();

  const tokens = (tokenRows.results ?? []).map((r) => r.token);
  if (tokens.length > 0) {
    const result = await sendFcmNotifications(env, {
      tokens,
      title: params.title,
      body: params.body,
      data: { ...(params.data ?? {}), notificationId: notifId, type: params.type },
      silent: params.silent,
    });
    for (const badToken of result.failedTokens) {
      await env.DB.prepare(`UPDATE device_tokens SET is_active = 0 WHERE token = ?`)
        .bind(badToken)
        .run();
    }
  }

  return { delivered: true };
}
