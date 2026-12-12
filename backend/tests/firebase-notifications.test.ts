import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { Messaging, MulticastMessage } from 'firebase-admin/messaging';
import { createFirebaseNotificationService } from '../src/firebase-notifications';

type RecordValue = Record<string, unknown>;

class MemoryFirestore {
  readonly collections = new Map<string, Map<string, RecordValue>>();

  collection(name: string) {
    let rows = this.collections.get(name);
    if (!rows) {
      rows = new Map();
      this.collections.set(name, rows);
    }
    const collectionRows = rows;
    const doc = (id: string) => {
      const reference = {
        id,
        async get() {
          const value = collectionRows.get(id);
          return {
            id,
            exists: value !== undefined,
            data: () => value && { ...value },
            get: (field: string) => value?.[field],
            ref: reference,
          };
        },
        async create(value: RecordValue) {
          if (collectionRows.has(id)) throw new Error('already exists');
          collectionRows.set(id, { ...value });
        },
        async set(value: RecordValue, options?: { merge?: boolean }) {
          collectionRows.set(id, options?.merge ? { ...collectionRows.get(id), ...value } : { ...value });
        },
        async update(value: RecordValue) {
          if (!collectionRows.has(id)) throw new Error('not found');
          collectionRows.set(id, { ...collectionRows.get(id), ...value });
        },
        async delete() {
          collectionRows.delete(id);
        },
      };
      return reference;
    };
    const query = (filters: Array<[string, string, unknown]> = []) => ({
      where(field: string, operator: string, value: unknown) {
        return query([...filters, [field, operator, value]]);
      },
      async get() {
        const docs = [...collectionRows.entries()]
          .filter(([, value]) =>
            filters.every(([field, operator, expected]) =>
              operator === '==' ? value[field] === expected : false
            )
          )
          .map(([id, value]) => {
            const reference = doc(id);
            return {
              id,
              ref: reference,
              exists: true,
              data: () => ({ ...value }),
              get: (field: string) => value[field],
            };
          });
        return { docs, size: docs.length };
      },
    });
    return {
      doc,
      where: (field: string, operator: string, value: unknown) =>
        query().where(field, operator, value),
    };
  }

  async runTransaction<T>(work: (transaction: this) => Promise<T>) {
    return work(this);
  }

  get(ref: { get(): Promise<unknown> }) {
    return ref.get();
  }

  create(ref: { create(value: RecordValue): Promise<void> }, value: RecordValue) {
    return ref.create(value);
  }

  set(
    ref: { set(value: RecordValue, options?: { merge?: boolean }): Promise<void> },
    value: RecordValue,
    options?: { merge?: boolean }
  ) {
    return ref.set(value, options);
  }

  update(ref: { update(value: RecordValue): Promise<void> }, value: RecordValue) {
    return ref.update(value);
  }

  batch() {
    const operations: Array<() => Promise<void>> = [];
    return {
      update: (ref: { update(value: RecordValue): Promise<void> }, value: RecordValue) => {
        operations.push(() => ref.update(value));
      },
      async commit() {
        for (const operation of operations) await operation();
      },
    };
  }
}

function harness(
  send: (message: MulticastMessage) => Promise<{
    responses: Array<{ success: boolean; error?: { code: string; message: string } }>;
  }> = async (message) => ({
    responses: message.tokens.map(() => ({ success: true })),
  })
) {
  let time = new Date('2026-12-11T12:00:00.000Z');
  const db = new MemoryFirestore();
  const sent: MulticastMessage[] = [];
  const errors: Array<{ event: string; details: Record<string, unknown> }> = [];
  const messaging = {
    async sendEachForMulticast(message: MulticastMessage) {
      sent.push(message);
      return send(message);
    },
  };
  const service = createFirebaseNotificationService(
    db as unknown as Firestore,
    messaging as unknown as Messaging,
    {
      now: () => time,
      logger: {
        error(event, details) {
          errors.push({ event, details });
        },
      },
    }
  );
  return {
    db,
    service,
    sent,
    errors,
    advance(milliseconds: number) {
      time = new Date(time.getTime() + milliseconds);
    },
  };
}

const event = (overrides: RecordValue = {}) => ({
  userId: 'user-1',
  type: 'event' as const,
  title: 'RUMORA event',
  body: 'Event details',
  ...overrides,
});

describe('Firebase notification service', () => {
  it('respects disabled preferences without persisting or sending', async () => {
    const { db, service, sent } = harness();
    await db.collection('user_preferences').doc('user-1').set({ notify_comments: 0 });

    const result = await service.dispatch(event({ type: 'comment' }));

    expect(result).toMatchObject({ delivered: false, reason: 'disabled_by_user_preference' });
    expect(db.collections.get('notifications')?.size ?? 0).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('deduplicates for 15 minutes but allows the same event afterward', async () => {
    const { db, service, advance } = harness();
    const input = event({ dedupKey: 'comment:post-1:comment-1' });

    expect((await service.dispatch(input)).delivered).toBe(true);
    expect(await service.dispatch(input)).toMatchObject({
      delivered: false,
      reason: 'deduplicated',
    });
    expect(db.collections.get('notifications')?.size).toBe(1);

    advance(15 * 60 * 1000 + 1);
    expect((await service.dispatch(input)).delivered).toBe(true);
    expect(db.collections.get('notifications')?.size).toBe(2);
  });

  it('honors recent dedupe keys on notifications persisted before this service', async () => {
    const { db, service } = harness();
    await db.collection('notifications').doc('old-notification').set({
      user_id: 'user-1',
      type: 'join_request',
      dedup_key: 'join_req:community-1:user-1',
      created_at: '2026-12-11T11:55:00.000Z',
    });

    await expect(service.dispatch(event({
      type: 'join_request',
      dedupKey: 'join_req:community-1:user-1',
    }))).resolves.toMatchObject({ delivered: false, reason: 'deduplicated' });
    expect(db.collections.get('notifications')?.size).toBe(1);
  });

  it('throttles at 25 notifications per rolling hour except system and moderation notices', async () => {
    const { db, service } = harness();
    for (let index = 0; index < 25; index++) {
      expect((await service.dispatch(event({ dedupKey: `event:${index}` }))).delivered).toBe(true);
    }

    expect(await service.dispatch(event({ dedupKey: 'event:25' }))).toMatchObject({
      delivered: false,
      reason: 'frequency_throttled',
    });
    expect((await service.dispatch(event({ type: 'system' }))).delivered).toBe(true);
    expect((await service.dispatch(event({ type: 'moderation' }))).delivered).toBe(true);
    expect(db.collections.get('notifications')?.size).toBe(27);
  });

  it('dispatches Firebase Admin messages and deactivates only invalid registration tokens', async () => {
    const { db, service, sent, errors } = harness(async (message) => ({
      responses: message.tokens.map((token) =>
        token === 'invalid-token'
          ? {
              success: false,
              error: {
                code: 'messaging/registration-token-not-registered',
                message: 'Unregistered',
              },
            }
          : token === 'transient-token'
            ? {
                success: false,
                error: { code: 'messaging/server-unavailable', message: 'Retry later' },
              }
            : { success: true }
      ),
    }));
    await db.collection('device_tokens').doc('good').set({
      user_id: 'user-1',
      token: 'valid-token',
      is_active: 1,
    });
    await db.collection('device_tokens').doc('invalid').set({
      user_id: 'user-1',
      token: 'invalid-token',
      is_active: 1,
    });
    await db.collection('device_tokens').doc('transient').set({
      user_id: 'user-1',
      token: 'transient-token',
      is_active: 1,
    });

    const result = await service.dispatch(event({
      data: { postId: 'post-1' },
      dedupKey: 'reaction:post-1',
    }));

    expect(result).toMatchObject({ delivered: true, pushFailures: 2 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      notification: { title: 'RUMORA event', body: 'Event details' },
      data: { postId: 'post-1', notificationId: result.notificationId, type: 'event' },
    });
    expect(db.collections.get('device_tokens')?.get('invalid')?.is_active).toBe(0);
    expect(db.collections.get('device_tokens')?.get('transient')?.is_active).toBe(1);
    expect(errors.map(({ event: name }) => name)).toContain('firebase_notification_push_failed');
  });

  it('persists in-app notifications and reports transient push failures without throwing', async () => {
    const { db, service, errors } = harness(async () => {
      throw new Error('FCM temporarily unavailable');
    });
    await db.collection('device_tokens').doc('token').set({
      user_id: 'user-1',
      token: 'valid-token',
      is_active: 1,
    });

    await expect(service.dispatch(event())).resolves.toMatchObject({
      delivered: true,
      pushFailures: 1,
    });
    expect(db.collections.get('notifications')?.size).toBe(1);
    expect(errors.map(({ event: name }) => name)).toContain(
      'firebase_notification_push_batch_failed'
    );
  });
});
