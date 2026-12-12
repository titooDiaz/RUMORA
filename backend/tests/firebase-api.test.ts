import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createFirebaseApp,
  FirebaseContentError,
  type FirebaseLocationRecord,
  type FirebaseNotificationStore,
  type FirebasePrincipal,
  type FirebaseContentStore,
  type FirebaseUserRecord,
  type FirebaseUserStore,
} from '../src/firebase-app';
import type { FirebaseNotificationInput } from '../src/firebase-notifications';

function createHarness({
  failUserLookup = false,
  contentError,
}: {
  failUserLookup?: boolean;
  contentError?: FirebaseContentError;
} = {}) {
  const users = new Map<string, FirebaseUserRecord>();
  const preferences = new Map<string, Record<string, unknown>>();
  const lifecycleCalls = {
    anonymized: [] as string[],
    revoked: [] as string[],
    deleted: [] as string[],
    currentTokensRemoved: [] as string[],
    allTokensRemoved: [] as string[],
  };
  const notificationCalls: FirebaseNotificationInput[] = [];
  const feedCalls: Parameters<FirebaseContentStore['getFeed']>[] = [];
  const userStore: FirebaseUserStore = {
    async getUser(uid) {
      if (failUserLookup) throw new Error('Firestore unavailable');
      return users.get(uid) ?? null;
    },
    async provisionUser(principal) {
      const current = users.get(principal.uid);
      if (current) return { user: current, isNewUser: false };
      const user: FirebaseUserRecord = {
        id: principal.uid,
        uid: principal.uid,
        username: 'test_user',
        displayName: principal.name || 'Test User',
        pseudonym: null,
        email: principal.email || null,
        avatarUrl: null,
        bio: '',
        municipalityId: null,
        barrioId: null,
        universityId: null,
        profileVisibility: 'public',
        status: 'active',
        onboardingCompleted: false,
        adminRoles: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      users.set(principal.uid, user);
      preferences.set(principal.uid, {
        user_id: principal.uid,
        notify_comments: 1,
        interest_tags_json: '[]',
      });
      return { user, isNewUser: true };
    },
    async updateUser(uid, updates) {
      const current = users.get(uid);
      if (!current) throw new Error('USER_NOT_FOUND');
      const user = { ...current, ...updates };
      users.set(uid, user);
      return user;
    },
    async anonymizeAccount(uid) {
      lifecycleCalls.anonymized.push(uid);
      const current = users.get(uid);
      if (current) users.set(uid, { ...current, status: 'deleted', displayName: 'Usuario eliminado' });
    },
    async getPreferences(uid) {
      return preferences.get(uid) ?? null;
    },
    async updatePreferences(uid, updates) {
      const next = { ...(preferences.get(uid) || {}), ...updates };
      preferences.set(uid, next);
      return next;
    },
  };
  const locations: FirebaseLocationRecord[] = [
    {
      id: 'loc_bucaramanga',
      parent_id: 'loc_santander',
      type: 'municipality',
      name: 'Bucaramanga',
      slug: 'bucaramanga',
      approx_lat: 7.1193,
      approx_lng: -73.1227,
      is_active: true,
    },
    {
      id: 'loc_bga_cabecera',
      parent_id: 'loc_bucaramanga',
      type: 'barrio',
      name: 'Cabecera del Llano',
      slug: 'cabecera-del-llano',
      approx_lat: 7.1173,
      approx_lng: -73.1095,
      is_active: true,
    },
  ];
  const notificationStore: FirebaseNotificationStore = {
    async listNotifications() {
      return {
        unreadCount: 0,
        notifications: [],
      };
    },
    async markNotificationRead() {},
    async markAllNotificationsRead() {},
    async registerDeviceToken() {},
    async removeDeviceToken(uid, token) {
      lifecycleCalls.currentTokensRemoved.push(`${uid}:${token}`);
    },
    async removeAllDeviceTokens(uid) {
      lifecycleCalls.allTokensRemoved.push(uid);
    },
  };
  const contentStore = {
    async createPost(_user: FirebaseUserRecord, input: { postType: string; content: string }, moderationStatus: string) {
      return {
        id: 'post-test-1',
        postType: input.postType,
        content: input.content,
        moderationStatus,
      };
    },
    async listPosts() {
      return { posts: [{ id: 'post-test-1', content: 'Test post' }], hasMore: false };
    },
    async getPost(id: string) {
      if (contentError) throw contentError;
      return id === 'post-test-1' ? { id, content: 'Test post' } : null;
    },
    async updatePost() {},
    async deletePost() {},
    async uploadPostMedia() {
      return {
        id: 'media-test-1',
        url: '/api/v1/posts/media/posts/post-test-1/media-test-1.png',
        mimeType: 'image/png',
        sizeBytes: 12,
        exifStripped: true,
      };
    },
    async getMedia() {
      return { bytes: new Uint8Array([1, 2, 3]), contentType: 'image/png' };
    },
    async listComments() {
      return [{ id: 'comment-test-1', postId: 'post-test-1', content: 'Comment' }];
    },
    async createComment(_postId: string, _user: FirebaseUserRecord, input: { content: string; parentCommentId?: string | null }) {
      return {
        comment: { id: 'comment-test-1', postId: 'post-test-1', content: input.content },
        notification: {
          userId: input.parentCommentId ? 'parent-author' : 'post-author',
          type: input.parentCommentId ? 'reply' : 'comment',
          title: 'New comment',
          body: input.content,
          data: { postId: 'post-test-1', commentId: 'comment-test-1' },
          dedupKey: `${input.parentCommentId ? 'reply' : 'comment'}:comment-test-1`,
        },
      };
    },
    async updateComment() {},
    async deleteComment() {},
    async react() {
      return {
        response: { reacted: true, reactionType: 'like', reactionCount: 1 },
        notification: {
          userId: 'post-author',
          type: 'reaction',
          title: 'New reaction',
          body: 'Someone reacted',
          data: { postId: 'post-test-1' },
          dedupKey: 'rxn:post:post-test-1',
        },
      };
    },
    async removeReaction() {
      return { reacted: false, reactionCount: 0 };
    },
    async getPoll() {
      return { id: 'poll-test-1', totalVotes: 0, options: [] };
    },
    async votePoll() {
      return { id: 'poll-test-1', totalVotes: 1, options: [] };
    },
    async closePoll() {
      return { id: 'poll-test-1', isClosed: true, totalVotes: 0, options: [] };
    },
    async getFeed(...args: Parameters<FirebaseContentStore['getFeed']>) {
      feedCalls.push(args);
      return { tab: 'new', period: 'week', items: [], hasMore: false };
    },
  } as unknown as FirebaseContentStore;
  const principal: FirebasePrincipal = {
    uid: 'firebase-user-1',
    email: 'person@example.com',
    email_verified: true,
    name: 'Test User',
  };

  const app = createFirebaseApp({
    async verifyIdToken(token) {
      if (token !== 'valid-firebase-id-token') throw new Error('Invalid Firebase token');
      return principal;
    },
    users: userStore,
    locations: { async listLocations() { return locations; } },
    notifications: notificationStore,
    notificationService: {
      async dispatch(input) {
        notificationCalls.push(input);
        return { delivered: true, notificationId: 'test-notification' };
      },
    },
    content: contentStore,
    analyticsSalt: () => 'test-analytics-salt',
    authAdmin: {
      async revokeRefreshTokens(uid) {
        lifecycleCalls.revoked.push(uid);
      },
      async deleteUser(uid) {
        lifecycleCalls.deleted.push(uid);
      },
    },
  });

  return { app, lifecycleCalls, notificationCalls, feedCalls };
}

describe('Firebase API contract', () => {
  it('provisions a user from a Firebase ID token and returns the legacy profile shape', async () => {
    const { app } = createHarness();
    const response = await app.request('/api/v1/auth/firebase', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-firebase-id-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ platform: 'android' }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      isNewUser: true,
      user: {
        id: 'firebase-user-1',
        username: 'test_user',
        display_name: 'Test User',
        adminRoles: [],
        isAdmin: false,
      },
    });
  });

  it('accepts Firebase ID tokens as Bearer credentials for /auth/me', async () => {
    const { app } = createHarness();
    await app.request('/api/v1/auth/firebase', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-firebase-id-token' },
    });

    const response = await app.request('/api/v1/auth/me', {
      headers: { Authorization: 'Bearer valid-firebase-id-token' },
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      user: { id: 'firebase-user-1', email: 'person@example.com' },
      preferences: { user_id: 'firebase-user-1' },
    });
  });

  it('rejects invalid login tokens and clearly marks unmigrated routes', async () => {
    const { app } = createHarness();
    const invalid = await app.request('/api/v1/auth/firebase', {
      method: 'POST',
      headers: { Authorization: 'Bearer invalid' },
    });
    const unsupported = await app.request('/api/v1/communities');

    expect(invalid.status).toBe(401);
    expect(unsupported.status).toBe(404);
    await expect(unsupported.json()).resolves.toMatchObject({
      error: { code: 'NOT_FOUND' },
    });
  });

  it('serves location filters and approximates without echoing or persisting coordinates', async () => {
    const { app } = createHarness();
    const list = await app.request('/api/v1/locations?type=barrio&q=cabecera');
    await expect(list.json()).resolves.toMatchObject({
      locations: [{ id: 'loc_bga_cabecera', parent_id: 'loc_bucaramanga' }],
    });

    const approximate = await app.request('/api/v1/locations/approximate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 7.1172, lng: -73.1094 }),
    });
    await expect(approximate.json()).resolves.toMatchObject({
      matched: true,
      municipality: { id: 'loc_bucaramanga' },
      barrio: { id: 'loc_bga_cabecera' },
      storedCoordinates: false,
    });
  });

  it('updates authenticated profile and preference records', async () => {
    const { app } = createHarness();
    const authorization = { Authorization: 'Bearer valid-firebase-id-token' };
    await app.request('/api/v1/auth/firebase', { method: 'POST', headers: authorization });

    const profile = await app.request('/api/v1/users/me', {
      method: 'PATCH',
      headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: 'Updated User', municipalityId: 'loc_bucaramanga' }),
    });
    expect(profile.status).toBe(200);
    await expect(profile.json()).resolves.toMatchObject({
      user: { display_name: 'Updated User', municipality_id: 'loc_bucaramanga' },
    });

    const prefs = await app.request('/api/v1/users/me/preferences', {
      method: 'PATCH',
      headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ notifyComments: false, interestTags: ['Music'] }),
    });
    await expect(prefs.json()).resolves.toMatchObject({
      preferences: { notify_comments: 0, interest_tags_json: '["music"]' },
    });
  });

  it('registers messaging tokens and serves authenticated notification operations', async () => {
    const { app } = createHarness();
    const authorization = { Authorization: 'Bearer valid-firebase-id-token' };
    await app.request('/api/v1/auth/firebase', { method: 'POST', headers: authorization });

    const register = await app.request('/api/v1/notifications/device-tokens', {
      method: 'POST',
      headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'test-messaging-token-123456789', platform: 'android' }),
    });
    expect(register.status).toBe(200);
    await expect(register.json()).resolves.toEqual({ registered: true });

    const list = await app.request('/api/v1/notifications', { headers: authorization });
    await expect(list.json()).resolves.toEqual({ unreadCount: 0, notifications: [] });

    const readAll = await app.request('/api/v1/notifications/read-all', {
      method: 'POST',
      headers: authorization,
    });
    await expect(readAll.json()).resolves.toEqual({ success: true });
  });

  it('lets Firestore lookup failures reach the API error handler', async () => {
    const { app } = createHarness({ failUserLookup: true });
    const response = await app.request('/api/v1/auth/me', {
      headers: { Authorization: 'Bearer valid-firebase-id-token' },
    });
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'INTERNAL_ERROR' },
    });
  });

  it('maps Firebase content errors to their HTTP status', async () => {
    const { app } = createHarness({
      contentError: new FirebaseContentError(403, 'FORBIDDEN', 'Solo el autor puede editar'),
    });
    const response = await app.request('/api/v1/posts/post-test-1');

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: 'FORBIDDEN',
        message: 'Solo el autor puede editar',
      },
    });
    expect(response.headers.get('X-Request-Id')).toMatch(/^req_/);
  });

  it('logs out, removes the current device token, and anonymizes Auth/Firestore account data', async () => {
    const { app, lifecycleCalls } = createHarness();
    const authorization = { Authorization: 'Bearer valid-firebase-id-token' };
    await app.request('/api/v1/auth/firebase', { method: 'POST', headers: authorization });

    const removed = await app.request(
      '/api/v1/notifications/device-tokens/test-messaging-token-123456789',
      { method: 'DELETE', headers: authorization }
    );
    expect(removed.status).toBe(200);
    await expect(removed.json()).resolves.toEqual({ deleted: true });

    const logout = await app.request('/api/v1/auth/logout?all=true', {
      method: 'POST',
      headers: authorization,
    });
    await expect(logout.json()).resolves.toEqual({ success: true });

    const deletion = await app.request('/api/v1/auth/account', {
      method: 'DELETE',
      headers: authorization,
    });
    expect(deletion.status).toBe(200);
    await expect(deletion.json()).resolves.toMatchObject({ success: true });
    const me = await app.request('/api/v1/auth/me', { headers: authorization });
    expect(me.status).toBe(401);
    expect(lifecycleCalls.currentTokensRemoved).toContain(
      'firebase-user-1:test-messaging-token-123456789'
    );
    expect(lifecycleCalls.revoked).toEqual(['firebase-user-1']);
    expect(lifecycleCalls.allTokensRemoved).toEqual(['firebase-user-1']);
    expect(lifecycleCalls.anonymized).toEqual(['firebase-user-1']);
    expect(lifecycleCalls.deleted).toEqual(['firebase-user-1']);
  });

  it('serves authenticated post CRUD, comments, reactions, polls, feed, and Storage routes', async () => {
    const { app, notificationCalls } = createHarness();
    const authorization = { Authorization: 'Bearer valid-firebase-id-token' };
    await app.request('/api/v1/auth/firebase', { method: 'POST', headers: authorization });

    const unauthenticatedCreate = await app.request('/api/v1/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ postType: 'opinion', content: 'This is a test post' }),
    });

    expect(unauthenticatedCreate.status).toBe(401);

    const created = await app.request('/api/v1/posts', {
      method: 'POST',
      headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ postType: 'opinion', content: 'This is a test post' }),
    });
    expect(created.status).toBe(201);
    await expect(created.json()).resolves.toMatchObject({
      moderationStatus: 'active',
      post: { id: 'post-test-1', postType: 'opinion' },
    });

    const detail = await app.request('/api/v1/posts/post-test-1');
    await expect(detail.json()).resolves.toMatchObject({ post: { id: 'post-test-1' } });

    const list = await app.request('/api/v1/posts?limit=10');
    await expect(list.json()).resolves.toMatchObject({
      posts: [{ id: 'post-test-1' }],
      limit: 10,
      offset: 0,
    });

    const edited = await app.request('/api/v1/posts/post-test-1', {
      method: 'PATCH',
      headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Edited test post' }),
    });
    await expect(edited.json()).resolves.toEqual({ updated: true });

    const comments = await app.request('/api/v1/posts/post-test-1/comments');
    await expect(comments.json()).resolves.toMatchObject({
      comments: [{ id: 'comment-test-1', postId: 'post-test-1' }],
    });
    const comment = await app.request('/api/v1/posts/post-test-1/comments', {
      method: 'POST',
      headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'A comment' }),
    });
    expect(comment.status).toBe(201);
    const reply = await app.request('/api/v1/posts/post-test-1/comments', {
      method: 'POST',
      headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Reply', parentCommentId: 'comment-test-1' }),
    });
    expect(reply.status).toBe(201);
    const editedComment = await app.request('/api/v1/comments/comment-test-1', {
      method: 'PATCH',
      headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Edited reply' }),
    });
    await expect(editedComment.json()).resolves.toEqual({ updated: true });

    const reaction = await app.request('/api/v1/reactions', {
      method: 'POST',
      headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetType: 'post', targetId: 'post-test-1', reactionType: 'like' }),
    });
    await expect(reaction.json()).resolves.toMatchObject({ reacted: true, reactionType: 'like' });
    expect(notificationCalls.map((call) => call.type)).toEqual([
      'comment',
      'reply',
      'reaction',
    ]);
    const removedReaction = await app.request(
      '/api/v1/reactions?targetType=post&targetId=post-test-1',
      { method: 'DELETE', headers: authorization }
    );
    await expect(removedReaction.json()).resolves.toMatchObject({ reacted: false });

    const poll = await app.request('/api/v1/polls/poll-test-1');
    await expect(poll.json()).resolves.toMatchObject({ poll: { id: 'poll-test-1' } });
    const vote = await app.request('/api/v1/polls/poll-test-1/vote', {
      method: 'POST',
      headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ optionId: 'option-1' }),
    });
    await expect(vote.json()).resolves.toMatchObject({ poll: { totalVotes: 1 } });
    const closePoll = await app.request('/api/v1/polls/poll-test-1/close', {
      method: 'POST',
      headers: authorization,
    });
    await expect(closePoll.json()).resolves.toMatchObject({ poll: { isClosed: true } });

    const upload = await app.request('/api/v1/posts/post-test-1/media', {
      method: 'POST',
      headers: { ...authorization, 'Content-Type': 'image/png' },
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
    });
    expect(upload.status).toBe(201);
    await expect(upload.json()).resolves.toMatchObject({
      media: { mimeType: 'image/png', exifStripped: true },
    });
    const media = await app.request(
      '/api/v1/posts/media/posts/post-test-1/media-test-1.png'
    );
    expect(media.status).toBe(200);
    expect(media.headers.get('Content-Type')).toBe('image/png');

    const feed = await app.request('/api/v1/feed?tab=new');
    await expect(feed.json()).resolves.toMatchObject({ tab: 'new', period: 'week' });

    const deletedComment = await app.request('/api/v1/comments/comment-test-1', {
      method: 'DELETE',
      headers: authorization,
    });
    await expect(deletedComment.json()).resolves.toEqual({ deleted: true });
    const deletedPost = await app.request('/api/v1/posts/post-test-1', {
      method: 'DELETE',
      headers: authorization,
    });
    await expect(deletedPost.json()).resolves.toEqual({ deleted: true });
  });

  it('passes feed location overrides and derives a salted anonymous identity from the forwarded client address', async () => {
    const { app, feedCalls } = createHarness();
    const response = await app.request(
      '/api/v1/feed?municipalityId=loc_test_city&barrioId=loc_test_barrio',
      { headers: { 'x-forwarded-for': '203.0.113.42, 198.51.100.10' } }
    );

    expect(response.status).toBe(200);
    expect(feedCalls[0]?.[5]).toEqual({
      municipalityId: 'loc_test_city',
      barrioId: 'loc_test_barrio',
      universityId: null,
      anonymousId: createHash('sha256')
        .update('test-analytics-salt:203.0.113.42')
        .digest('hex'),
    });
  });
});
