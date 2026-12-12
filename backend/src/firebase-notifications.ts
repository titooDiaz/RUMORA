import { createHash, randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { Messaging, MulticastMessage } from 'firebase-admin/messaging';

export type FirebaseNotificationType =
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

export interface FirebaseNotificationInput {
  userId: string;
  type: FirebaseNotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  dedupKey?: string;
  silent?: boolean;
}

export interface FirebaseNotificationDispatcher {
  dispatch(input: FirebaseNotificationInput): Promise<{
    delivered: boolean;
    reason?: 'disabled_by_user_preference' | 'deduplicated' | 'frequency_throttled';
    notificationId?: string;
    pushFailures?: number;
  }>;
}

export interface FirebaseNotificationLogger {
  error(event: string, details: Record<string, unknown>): void;
}

const preferenceFields: Partial<Record<FirebaseNotificationType, string>> = {
  comment: 'notify_comments',
  reply: 'notify_replies',
  reaction: 'notify_reactions',
  join_request: 'notify_join_requests',
  join_accepted: 'notify_join_accepted',
  community_activity: 'notify_community_activity',
  trend: 'notify_trends',
  event: 'notify_events',
};

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;
const HOURLY_LIMIT = 25;

function asMillis(value: unknown): number {
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === 'object' && 'toDate' in value) {
    const date = (value as { toDate(): Date }).toDate();
    return date.getTime();
  }
  return 0;
}

function tokenData(data: Record<string, unknown>, notificationId: string, type: string) {
  return Object.fromEntries(
    Object.entries({ ...data, notificationId, type }).map(([key, value]) => [
      key,
      typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value),
    ])
  );
}

function isInvalidToken(code: string | undefined) {
  return code === 'messaging/registration-token-not-registered' ||
    code === 'messaging/invalid-registration-token';
}

export function createFirebaseNotificationService(
  firestore: Firestore,
  messaging: Messaging,
  options: {
    now?: () => Date;
    logger?: FirebaseNotificationLogger;
  } = {}
): FirebaseNotificationDispatcher {
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? {
    error: (event: string, details: Record<string, unknown>) => console.error(event, details),
  };
  const notifications = firestore.collection('notifications');
  const deviceTokens = firestore.collection('device_tokens');
  const preferences = firestore.collection('user_preferences');
  const rateLimits = firestore.collection('notification_rate_limits');
  const dedupeRecords = firestore.collection('notification_dedupe');

  const deliverPush = async (
    userId: string,
    title: string,
    body: string,
    type: FirebaseNotificationType,
    data: Record<string, unknown>,
    notificationId: string,
    silent: boolean
  ): Promise<number> => {
    let activeTokens;
    try {
      const snapshot = await deviceTokens.where('user_id', '==', userId).get();
      activeTokens = snapshot.docs.filter((doc) => {
        const active = doc.get('is_active');
        return active !== false && active !== 0;
      });
    } catch (error) {
      logger.error('firebase_notification_tokens_read_failed', {
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
      return 1;
    }

    let failures = 0;
    for (let offset = 0; offset < activeTokens.length; offset += 500) {
      const tokenDocs = activeTokens.slice(offset, offset + 500);
      const tokens = tokenDocs.map((doc) => String(doc.get('token') || ''));
      const message: MulticastMessage = {
        tokens,
        data: tokenData(data, notificationId, type),
        ...(silent
          ? { apns: { payload: { aps: { contentAvailable: true } } } }
          : {
              notification: { title, body },
              android: { priority: 'high' },
              apns: { payload: { aps: { sound: 'default' } } },
            }),
      };

      let response;
      try {
        response = await messaging.sendEachForMulticast(message);
      } catch (error) {
        failures += tokens.length;
        logger.error('firebase_notification_push_batch_failed', {
          userId,
          tokenCount: tokens.length,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      const invalid: typeof tokenDocs = [];
      response.responses.forEach((result, index) => {
        if (result.success) return;
        failures++;
        const code = result.error?.code;
        const tokenDoc = tokenDocs[index];
        if (isInvalidToken(code) && tokenDoc) invalid.push(tokenDoc);
        else {
          logger.error('firebase_notification_push_failed', {
            userId,
            tokenIndex: index,
            code: code ?? 'unknown',
            error: result.error?.message ?? 'FCM delivery failed',
          });
        }
      });

      if (invalid.length) {
        const batch = firestore.batch();
        for (const tokenDoc of invalid) batch.update(tokenDoc.ref, { is_active: 0 });
        try {
          await batch.commit();
        } catch (error) {
          logger.error('firebase_notification_invalid_token_deactivation_failed', {
            userId,
            tokenCount: invalid.length,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
    return failures;
  };

  return {
    async dispatch(input) {
      const currentTime = now();
      const createdAt = currentTime.toISOString();
      const preferenceField = preferenceFields[input.type];
      const preferenceRef = preferences.doc(input.userId);
      const rateRef = rateLimits.doc(input.userId);
      const dedupeId = input.dedupKey
        ? createHash('sha256').update(`${input.userId}\0${input.dedupKey}`).digest('hex')
        : null;
      const dedupeRef = dedupeId ? dedupeRecords.doc(dedupeId) : null;
      let priorDedupeTime: string | null = null;
      if (dedupeRef && !(await dedupeRef.get()).exists) {
        const prior = await notifications
          .where('dedup_key', '==', input.dedupKey)
          .get();
        const cutoff = currentTime.getTime() - FIFTEEN_MINUTES;
        const recent = prior.docs
          .filter((doc) => doc.get('user_id') === input.userId)
          .map((doc) => doc.get('created_at'))
          .filter((timestamp): timestamp is string =>
            typeof timestamp === 'string' && asMillis(timestamp) >= cutoff
          )
          .sort((left, right) => asMillis(right) - asMillis(left));
        priorDedupeTime = recent[0] ?? null;
      }

      let previousHour: string[] = [];
      if (!(await rateRef.get()).exists) {
        const prior = await notifications.where('user_id', '==', input.userId).get();
        const cutoff = currentTime.getTime() - ONE_HOUR;
        previousHour = prior.docs
          .map((doc) => doc.get('created_at'))
          .filter((timestamp): timestamp is string =>
            typeof timestamp === 'string' && asMillis(timestamp) >= cutoff
          );
      }

      const notificationId = `ntf_${randomUUID().replace(/-/g, '')}`;
      const notificationRef = notifications.doc(notificationId);
      const decision = await firestore.runTransaction(async (transaction) => {
        const [preference, rate, dedupe] = await Promise.all([
          transaction.get(preferenceRef),
          transaction.get(rateRef),
          dedupeRef ? transaction.get(dedupeRef) : Promise.resolve(null),
        ]);

        if (preferenceField && preference.exists) {
          const enabled = preference.get(preferenceField);
          if (enabled === false || enabled === 0) {
            return { delivered: false as const, reason: 'disabled_by_user_preference' as const };
          }
        }

        if (
          dedupe?.exists &&
          currentTime.getTime() - asMillis(dedupe.get('created_at')) < FIFTEEN_MINUTES
        ) {
          return { delivered: false as const, reason: 'deduplicated' as const };
        }
        if (!dedupe?.exists && priorDedupeTime && dedupeRef) {
          transaction.set(dedupeRef, {
            user_id: input.userId,
            dedup_key: input.dedupKey,
            notification_id: 'existing_notification',
            created_at: priorDedupeTime,
          });
          return { delivered: false as const, reason: 'deduplicated' as const };
        }

        const cutoff = currentTime.getTime() - ONE_HOUR;
        const recent = (
          rate.exists && Array.isArray(rate.get('recent_notification_times'))
            ? rate.get('recent_notification_times') as string[]
            : previousHour
        ).filter((timestamp) => asMillis(timestamp) >= cutoff);
        const exempt = input.type === 'moderation' || input.type === 'system';
        if (!exempt && recent.length >= HOURLY_LIMIT) {
          return { delivered: false as const, reason: 'frequency_throttled' as const };
        }

        transaction.create(notificationRef, {
          id: notificationId,
          user_id: input.userId,
          type: input.type,
          title: input.title,
          body: input.body,
          data_json: JSON.stringify(input.data ?? {}),
          is_read: false,
          dedup_key: input.dedupKey ?? null,
          created_at: createdAt,
        });
        transaction.set(
          rateRef,
          { recent_notification_times: [...recent, createdAt], updated_at: createdAt },
          { merge: true }
        );
        if (dedupeRef) {
          transaction.set(dedupeRef, {
            user_id: input.userId,
            dedup_key: input.dedupKey,
            notification_id: notificationId,
            created_at: createdAt,
          });
        }
        return { delivered: true as const, notificationId };
      });

      if (!decision.delivered) return decision;
      const pushFailures = await deliverPush(
        input.userId,
        input.title,
        input.body,
        input.type,
        input.data ?? {},
        decision.notificationId,
        input.silent ?? false
      );
      return { ...decision, pushFailures };
    },
  };
}
