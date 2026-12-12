import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import type { Firestore } from 'firebase-admin/firestore';
import {
  createFirebaseSocialRoutes,
} from '../src/firebase-social-routes';
import type { FirebaseUserRecord } from '../src/firebase-app';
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
        async set(value: Stored, options?: { merge?: boolean }) {
          collectionRows.set(id, options?.merge ? { ...collectionRows.get(id), ...value } : { ...value });
        },
        async create(value: Stored) {
          if (collectionRows.has(id)) throw new Error('already exists');
          collectionRows.set(id, { ...value });
        },
        async update(value: Stored) {
          if (!collectionRows.has(id)) throw new Error('not found');
          collectionRows.set(id, { ...collectionRows.get(id), ...value });
        },
        async delete() {
          collectionRows.delete(id);
        },
      };
      return reference;
    };
    const query = (filters: Array<[string, unknown]> = [], max = Number.MAX_SAFE_INTEGER) => ({
      where(field: string, _operator: string, value: unknown) {
        return query([...filters, [field, value]], max);
      },
      limit(value: number) {
        return query(filters, value);
      },
      async get() {
        const docs = [...collectionRows.entries()]
          .filter(([, value]) => filters.every(([field, expected]) => value[field] === expected))
          .slice(0, max)
          .map(([id, value]) => ({
            id,
            data: () => ({ ...value }),
            get: (field: string) => value[field],
          }));
        return { docs, size: docs.length };
      },
    });
    return {
      doc,
      get: () => query().get(),
      where: (field: string, operator: string, value: unknown) => query().where(field, operator, value),
      limit: (value: number) => query().limit(value),
    };
  }

  async runTransaction<T>(work: (transaction: this) => Promise<T>) {
    return work(this);
  }

  create(ref: ReturnType<MemoryFirestore['collection']>['doc'], value: Stored) {
    return ref.create(value);
  }

  set(
    ref: ReturnType<MemoryFirestore['collection']>['doc'],
    value: Stored,
    options?: { merge?: boolean }
  ) {
    return ref.set(value, options);
  }

  update(ref: ReturnType<MemoryFirestore['collection']>['doc'], value: Stored) {
    return ref.update(value);
  }

  batch() {
    const operations: Array<() => Promise<void>> = [];
    return {
      set: (ref: ReturnType<MemoryFirestore['collection']>['doc'], value: Stored, options?: { merge?: boolean }) => {
        operations.push(() => ref.set(value, options));
      },
      update: (ref: ReturnType<MemoryFirestore['collection']>['doc'], value: Stored) => {
        operations.push(() => ref.update(value));
      },
      delete: (ref: ReturnType<MemoryFirestore['collection']>['doc']) => {
        operations.push(() => ref.delete());
      },
      async commit() {
        for (const operation of operations) await operation();
      },
    };
  }
}

const user: FirebaseUserRecord = {
  id: 'viewer',
  uid: 'viewer',
  username: 'viewer',
  displayName: 'Viewer',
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
  adminRoles: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function makeApp(
  firestore: MemoryFirestore,
  authenticated = false,
  notificationService: FirebaseNotificationDispatcher = {
    async dispatch() {
      return { delivered: true };
    },
  },
  currentUser = user
) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.set('user', authenticated ? currentUser : null);
    c.set('requestId', 'test-request');
    c.set('ipHash', 'test-ip');
    await next();
  });
  app.route('/', createFirebaseSocialRoutes(firestore as unknown as Firestore, notificationService));
  return app;
}

describe('Firebase social routes', () => {
  it('does not disclose private profile statistics to other viewers', async () => {
    const db = new MemoryFirestore();
    db.collection('users').doc('private-user').set({
      username: 'hidden_user',
      displayName: 'Hidden',
      profileVisibility: 'private',
      status: 'active',
    });
    const response = await makeApp(db, true).request('/users/hidden_user');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      user: { id: 'private-user', isPrivate: true },
      stats: { publicPosts: 0, followers: 0, following: 0 },
    });
  });

  it('requires an authenticated owner for community creation', async () => {
    const response = await makeApp(new MemoryFirestore()).request('/communities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Neighborhood Circle' }),
    });
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'UNAUTHORIZED', requestId: 'test-request' },
    });
  });

  it('blocks a user, removes mutual follows, and omits that user from discovery', async () => {
    const db = new MemoryFirestore();
    db.collection('users').doc('target').set({
      username: 'target_user',
      displayName: 'Target User',
      profileVisibility: 'public',
      status: 'active',
    });
    db.collection('follows').doc('existing-follow').set({
      follower_id: user.id,
      target_type: 'user',
      target_id: 'target',
    });
    const app = makeApp(db, true);
    const blocked = await app.request('/users/target/block', { method: 'POST' });
    expect(blocked.status).toBe(200);
    const search = await app.request('/users/search?q=target');
    await expect(search.json()).resolves.toEqual({ users: [] });
    const blockList = await app.request('/users/me/blocks');
    await expect(blockList.json()).resolves.toMatchObject({
      blocks: [{ id: 'target', username: 'target_user' }],
    });
    expect(db.collections.get('follows')?.has('existing-follow')).toBe(false);
  });

  it('enforces a minimum of three distinct authors for map activity counts', async () => {
    const db = new MemoryFirestore();
    db.collection('locations').doc('zone-1').set({
      type: 'barrio',
      name: 'Zone One',
      slug: 'zone-one',
      parent_id: 'municipality-1',
      approx_lat: 7.1,
      approx_lng: -73.1,
      is_active: true,
    });
    for (const authorId of ['author-1', 'author-2']) {
      db.collection('posts').doc(authorId).set({
        author_id: authorId,
        barrio_id: 'zone-1',
        created_at: new Date().toISOString(),
        moderation_status: 'active',
        reaction_count: 2,
        comment_count: 1,
      });
    }
    const app = makeApp(db);
    const suppressed = await app.request('/map/activity?municipalityId=municipality-1');
    await expect(suppressed.json()).resolves.toMatchObject({
      zones: [
        {
          locationId: 'zone-1',
          postCount: 0,
          interactionVolume: 0,
          hasVisibleActivity: false,
          privacySuppressed: true,
        },
      ],
    });

    db.collection('posts').doc('author-3').set({
      author_id: 'author-3',
      barrio_id: 'zone-1',
      created_at: new Date().toISOString(),
      moderation_status: 'active',
      reaction_count: 2,
      comment_count: 1,
    });
    const visible = await app.request('/map/activity?municipalityId=municipality-1');
    await expect(visible.json()).resolves.toMatchObject({
      zones: [{ locationId: 'zone-1', postCount: 3, interactionVolume: 9, hasVisibleActivity: true }],
    });
  });

  it('creates a community with its owner membership and initializes mine discovery', async () => {
    const db = new MemoryFirestore();
    const app = makeApp(db, true);
    const created = await app.request('/communities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Neighborhood Circle' }),
    });
    expect(created.status).toBe(201);
    const body = await created.json();
    expect(body.community).toMatchObject({
      name: 'Neighborhood Circle',
      owner_id: user.id,
      member_count: 1,
      rules: [],
    });
    const list = await app.request('/communities?mine=true');
    await expect(list.json()).resolves.toMatchObject({
      communities: [{ id: body.community.id, my_role: 'owner', my_membership_status: 'active' }],
    });
  });

  it('dispatches join-request and accepted-membership notifications after membership changes', async () => {
    const db = new MemoryFirestore();
    const notifications: FirebaseNotificationInput[] = [];
    const app = makeApp(db, true, {
      async dispatch(input) {
        notifications.push(input);
        return { delivered: true };
      },
    });
    db.collection('communities').doc('community-1').set({
      id: 'community-1',
      name: 'Neighborhood Circle',
      owner_id: 'owner-1',
      visibility: 'public',
      membership_mode: 'approval',
      member_count: 1,
      deleted_at: null,
    });
    db.collection('community_members').doc('community-1__owner-1').set({
      community_id: 'community-1',
      user_id: 'owner-1',
      role: 'owner',
      status: 'active',
    });

    const requested = await app.request('/communities/community-1/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Please let me join' }),
    });
    expect(requested.status).toBe(200);
    db.collection('community_members').doc('community-1__applicant').set({
      community_id: 'community-1',
      user_id: 'applicant',
      role: 'member',
      status: 'pending',
    });
    const owner = { ...user, id: 'owner-1', uid: 'owner-1', username: 'owner' };
    const reviewed = makeApp(db, true, {
      async dispatch(input) {
        notifications.push(input);
        return { delivered: true };
      },
    }, owner);
    const accepted = await reviewed.request('/communities/community-1/requests/applicant/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve' }),
    });

    expect(accepted.status).toBe(200);
    expect(notifications.map(({ type }) => type)).toEqual(['join_request', 'join_accepted']);
    expect(notifications[0]).toMatchObject({
      userId: 'owner-1',
      dedupKey: 'join_req:community-1:viewer',
    });
    expect(notifications[1]).toMatchObject({
      userId: 'applicant',
      dedupKey: 'join_acc:community-1:applicant',
    });
  });
});
