import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { FirebaseUserRecord } from '../src/firebase-app';
import {
  createFirebaseOperationsRoutes,
  type FirebaseOperationsSecretProviders,
} from '../src/firebase-operations-routes';
import type {
  FirebaseNotificationDispatcher,
  FirebaseNotificationInput,
} from '../src/firebase-notifications';

type Stored = Record<string, unknown>;

class MemoryFirestore {
  readonly collections = new Map<string, Map<string, Stored>>();

  collection(name: string) {
    let rows = this.collections.get(name);
    if (!rows) {
      rows = new Map();
      this.collections.set(name, rows);
    }
    const collectionRows = rows;
    return {
      doc: (id: string) => {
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
          async create(value: Stored) {
            if (collectionRows.has(id)) throw new Error('already exists');
            collectionRows.set(id, { ...value });
          },
          async set(value: Stored, options?: { merge?: boolean }) {
            collectionRows.set(id, options?.merge ? { ...collectionRows.get(id), ...value } : { ...value });
          },
          async update(value: Stored) {
            if (!collectionRows.has(id)) throw new Error('not found');
            collectionRows.set(id, { ...collectionRows.get(id), ...value });
          },
        };
        return reference;
      },
    };
  }

  async runTransaction<T>(work: (transaction: this) => Promise<T>) {
    return work(this);
  }

  get(ref: { get(): Promise<unknown> }) {
    return ref.get();
  }

  create(ref: { create(value: Stored): Promise<void> }, value: Stored) {
    return ref.create(value);
  }

  set(ref: { set(value: Stored, options?: { merge?: boolean }): Promise<void> }, value: Stored, options?: { merge?: boolean }) {
    return ref.set(value, options);
  }

  update(ref: { update(value: Stored): Promise<void> }, value: Stored) {
    return ref.update(value);
  }
}

function createHarness(
  user: FirebaseUserRecord | null,
  firestore: Firestore = {
    collection: () => ({ get: async () => ({ docs: [] }) }),
  } as unknown as Firestore,
  notificationService: FirebaseNotificationDispatcher = {
    async dispatch() {
      return { delivered: true };
    },
  },
  secrets: FirebaseOperationsSecretProviders = {
    adminBootstrapSecret: () => 'test-bootstrap-secret',
    analyticsSalt: () => 'test-analytics-salt',
  }
) {
  const app = new Hono<{
    Variables: { user: FirebaseUserRecord | null; requestId: string; ipHash: string };
  }>();
  app.use('*', async (c, next) => {
    c.set('user', user);
    c.set('requestId', 'req_test');
    c.set('ipHash', 'ip_test');
    await next();
  });
  app.route('/api/v1', createFirebaseOperationsRoutes(firestore, notificationService, secrets));
  return app;
}

function user(adminRoles: string[] = []): FirebaseUserRecord {
  return {
    id: 'user-1',
    uid: 'user-1',
    username: 'test_user',
    displayName: 'Test User',
    pseudonym: null,
    email: null,
    avatarUrl: null,
    bio: '',
    municipalityId: null,
    barrioId: null,
    universityId: null,
    profileVisibility: 'public',
    status: 'active',
    onboardingCompleted: true,
    adminRoles,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('Firebase operations routes access controls', () => {
  it('requires an authenticated Firebase user for bootstrap and finance', async () => {
    const app = createHarness(null);
    const bootstrap = await app.request('/api/v1/admin/bootstrap', { method: 'POST' });
    const finance = await app.request('/api/v1/finance/summary');

    expect(bootstrap.status).toBe(401);
    expect(finance.status).toBe(401);
  });

  it('enforces privileged roles before reading administrative or finance data', async () => {
    const app = createHarness(user());
    const config = await app.request('/api/v1/admin/config');
    const finance = await app.request('/api/v1/finance/summary');

    expect(config.status).toBe(403);
    expect(finance.status).toBe(403);
  });

  it('keeps global moderation queues limited to global moderators', async () => {
    const app = createHarness(user(['ads_admin']));
    const response = await app.request('/api/v1/moderation/global/queue');

    expect(response.status).toBe(403);
  });

  it('lets super administrators pass the shared admin-role gate', async () => {
    const app = createHarness(user(['super_admin']));
    const response = await app.request('/api/v1/admin/config');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ config: [] });
  });

  it('rejects suspended users from authenticated operations', async () => {
    const suspended = { ...user(), status: 'suspended' };
    const app = createHarness(suspended);
    const response = await app.request('/api/v1/moderation/reports', { method: 'POST' });

    expect(response.status).toBe(403);
  });

  it('dispatches a moderation notification only after the action is persisted', async () => {
    const db = new MemoryFirestore();
    const notifications: FirebaseNotificationInput[] = [];
    db.collection('reports').doc('report-1').set({
      target_type: 'user',
      target_id: 'affected-user',
      community_id: null,
      status: 'open',
    });
    db.collection('users').doc('affected-user').set({ status: 'active' });
    const app = createHarness(user(['global_moderator']), db as unknown as Firestore, {
      async dispatch(input) {
        notifications.push(input);
        return { delivered: true };
      },
    });

    const response = await app.request('/api/v1/moderation/reports/report-1/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionType: 'warn', reason: 'Please follow community guidelines' }),
    });

    expect(response.status).toBe(200);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      userId: 'affected-user',
      type: 'moderation',
      data: { moderationActionId: expect.any(String) },
    });
    expect(db.collections.get('moderation_actions')?.size).toBe(1);
    expect(db.collections.get('reports')?.get('report-1')?.status).toBe('resolved');
  });

  it('reads the injected analytics salt while handling an ad event request', async () => {
    const db = new MemoryFirestore();
    let analyticsSaltReads = 0;
    db.collection('advertisements').doc('active-ad').set({
      status: 'active',
      impression_count: 0,
      click_count: 0,
    });
    const app = createHarness(null, db as unknown as Firestore, undefined, {
      adminBootstrapSecret: () => 'test-bootstrap-secret',
      analyticsSalt: () => {
        analyticsSaltReads++;
        return 'deterministic-test-salt';
      },
    });

    const response = await app.request('/api/v1/ads/campaigns/active-ad/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType: 'impression' }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ recorded: true });
    expect(analyticsSaltReads).toBe(1);
  });
});
