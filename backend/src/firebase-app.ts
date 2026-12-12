import { createHash, randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { assessContentRisk } from './shared/riskAnalyzer';
import { validateAndSanitizeImage } from './shared/media';
import { AppError } from './shared/errors';
import type {
  FirebaseNotificationDispatcher,
  FirebaseNotificationInput,
} from './firebase-notifications';

export interface FirebasePrincipal {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

export interface FirebaseUserRecord {
  id: string;
  uid: string;
  username: string;
  displayName: string;
  pseudonym: string | null;
  email: string | null;
  avatarUrl: string | null;
  bio: string;
  municipalityId: string | null;
  barrioId: string | null;
  universityId: string | null;
  profileVisibility: string;
  status: string;
  onboardingCompleted: boolean;
  adminRoles: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FirebaseLocationRecord {
  id: string;
  parent_id: string | null;
  type: string;
  name: string;
  slug: string;
  approx_lat: number | null;
  approx_lng: number | null;
  is_active: boolean;
}

export interface FirebaseUserStore {
  getUser(uid: string): Promise<FirebaseUserRecord | null>;
  updateUser(uid: string, updates: Partial<FirebaseUserRecord>): Promise<FirebaseUserRecord>;
  anonymizeAccount(uid: string): Promise<void>;
  getPreferences(uid: string): Promise<Record<string, unknown> | null>;
  updatePreferences(uid: string, updates: Record<string, unknown>): Promise<Record<string, unknown>>;
  provisionUser(principal: FirebasePrincipal): Promise<{
    user: FirebaseUserRecord;
    isNewUser: boolean;
  }>;
}

export interface FirebaseLocationStore {
  listLocations(): Promise<FirebaseLocationRecord[]>;
}

export interface FirebaseNotificationStore {
  listNotifications(
    uid: string,
    limit: number,
    unreadOnly: boolean
  ): Promise<{ notifications: Array<Record<string, unknown>>; unreadCount: number }>;
  markNotificationRead(uid: string, id: string): Promise<void>;
  markAllNotificationsRead(uid: string): Promise<void>;
  registerDeviceToken(uid: string, token: string, platform: string): Promise<void>;
  removeDeviceToken(uid: string, token: string): Promise<void>;
  removeAllDeviceTokens(uid: string): Promise<void>;
}

export interface FirebaseContentStore {
  createPost(user: FirebaseUserRecord, input: FirebasePostInput, moderationStatus: string): Promise<Record<string, unknown>>;
  listPosts(filters: {
    viewer: FirebaseUserRecord | null;
    limit: number;
    offset: number;
    communityId?: string;
    postType?: string;
    username?: string;
  }): Promise<{ posts: Array<Record<string, unknown>>; hasMore: boolean }>;
  getPost(id: string, viewer: FirebaseUserRecord | null): Promise<Record<string, unknown> | null>;
  updatePost(id: string, uid: string, updates: Partial<FirebasePostInput>): Promise<void>;
  deletePost(id: string, uid: string, admin: boolean): Promise<void>;
  uploadPostMedia(id: string, uid: string, file: {
    bytes: Uint8Array;
    mimeType: string;
    extension: string;
  }): Promise<Record<string, unknown>>;
  getMedia(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  listComments(postId: string, viewer: FirebaseUserRecord | null, limit: number, offset: number): Promise<Array<Record<string, unknown>>>;
  createComment(
    postId: string,
    user: FirebaseUserRecord,
    input: FirebaseCommentInput
  ): Promise<{ comment: Record<string, unknown>; notification?: FirebaseNotificationInput }>;
  updateComment(id: string, uid: string, content: string): Promise<void>;
  deleteComment(id: string, uid: string, admin: boolean): Promise<void>;
  react(
    uid: string,
    targetType: 'post' | 'comment',
    targetId: string,
    reactionType: string
  ): Promise<{ response: Record<string, unknown>; notification?: FirebaseNotificationInput }>;
  removeReaction(uid: string, targetType: 'post' | 'comment', targetId: string): Promise<Record<string, unknown>>;
  getPoll(id: string, viewer: FirebaseUserRecord | null): Promise<Record<string, unknown> | null>;
  votePoll(id: string, uid: string, optionId: string): Promise<Record<string, unknown>>;
  closePoll(id: string, uid: string, admin: boolean): Promise<Record<string, unknown>>;
  getFeed(
    viewer: FirebaseUserRecord | null,
    tab: string,
    period: string,
    limit: number,
    offset: number,
    location: {
      municipalityId: string | null;
      barrioId: string | null;
      universityId: string | null;
      anonymousId: string;
    }
  ): Promise<Record<string, unknown>>;
}

export interface FirebaseAuthAdmin {
  revokeRefreshTokens(uid: string): Promise<void>;
  deleteUser(uid: string): Promise<void>;
}

export interface FirebasePostInput {
  postType: string;
  identityMode: 'public' | 'pseudonym' | 'anonymous';
  title?: string | null;
  content: string;
  communityId?: string | null;
  municipalityId?: string | null;
  barrioId?: string | null;
  universityId?: string | null;
  tags: string[];
  eventAt?: string | null;
  poll?: {
    question: string;
    options: string[];
    allowVoteChange: boolean;
    closesAt?: string | null;
  };
}

export interface FirebaseCommentInput {
  content: string;
  parentCommentId?: string | null;
  identityMode: 'public' | 'pseudonym' | 'anonymous';
}

export class FirebaseContentError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export interface FirebaseAppOptions {
  verifyIdToken(token: string): Promise<FirebasePrincipal>;
  users: FirebaseUserStore;
  locations: FirebaseLocationStore;
  notifications: FirebaseNotificationStore;
  notificationService: FirebaseNotificationDispatcher;
  content: FirebaseContentStore;
  authAdmin: FirebaseAuthAdmin;
  corsOrigins?: string;
  analyticsSalt?: () => string;
  environment?: string;
  apiVersion?: string;
}

interface FirebaseVariables {
  user: FirebaseUserRecord | null;
  principal: FirebasePrincipal | null;
  requestId: string;
  ipHash: string;
}

const firebaseLoginSchema = z
  .object({
    platform: z.enum(['android', 'ios', 'web']).optional(),
    deviceName: z.string().max(120).optional(),
  })
  .optional();

const profileSchema = z.object({
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_]+$/).optional(),
  displayName: z.string().min(1).max(60).optional(),
  pseudonym: z.string().min(2).max(40).nullable().optional(),
  bio: z.string().max(300).optional(),
  avatarUrl: z.string().url().max(500).nullable().optional(),
  municipalityId: z.string().nullable().optional(),
  barrioId: z.string().nullable().optional(),
  universityId: z.string().nullable().optional(),
  profileVisibility: z.enum(['public', 'community_only', 'private']).optional(),
  onboardingCompleted: z.boolean().optional(),
});

const preferencesSchema = z.object({
  notifyComments: z.boolean().optional(),
  notifyReplies: z.boolean().optional(),
  notifyReactions: z.boolean().optional(),
  notifyJoinRequests: z.boolean().optional(),
  notifyJoinAccepted: z.boolean().optional(),
  notifyCommunityActivity: z.boolean().optional(),
  notifyTrends: z.boolean().optional(),
  notifyEvents: z.boolean().optional(),
  quietHoursStart: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  quietHoursEnd: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  interestTags: z.array(z.string().min(1).max(30)).max(20).optional(),
  defaultIdentityMode: z.enum(['public', 'pseudonym', 'anonymous']).optional(),
  allowLocationRecommendations: z.boolean().optional(),
  showUniversityBadge: z.boolean().optional(),
});

const createPostSchema = z.object({
  postType: z.enum(['chisme', 'confesion', 'opinion', 'pregunta', 'historia', 'meme', 'experiencia', 'recomendacion', 'evento']),
  identityMode: z.enum(['public', 'pseudonym', 'anonymous']).default('public'),
  title: z.string().max(140).nullable().optional(),
  content: z.string().min(3).max(4000),
  communityId: z.string().nullable().optional(),
  municipalityId: z.string().nullable().optional(),
  barrioId: z.string().nullable().optional(),
  universityId: z.string().nullable().optional(),
  tags: z.array(z.string().min(1).max(32)).max(6).default([]),
  eventAt: z.string().nullable().optional(),
  poll: z.object({
    question: z.string().min(4).max(200),
    options: z.array(z.string().min(1).max(80)).min(2).max(6),
    allowVoteChange: z.boolean().default(true),
    closesAt: z.string().nullable().optional(),
  }).optional(),
});

const updatePostSchema = z.object({
  title: z.string().max(140).nullable().optional(),
  content: z.string().min(3).max(4000).optional(),
  tags: z.array(z.string().min(1).max(32)).max(6).optional(),
});

const commentSchema = z.object({
  content: z.string().min(1).max(2000),
  parentCommentId: z.string().nullable().optional(),
  identityMode: z.enum(['public', 'pseudonym', 'anonymous']).default('public'),
});

const reactionSchema = z.object({
  targetType: z.enum(['post', 'comment']),
  targetId: z.string().min(1),
  reactionType: z.enum(['upvote', 'downvote', 'like', 'fire', 'laugh', 'support']),
});
const preferenceFields: Record<string, string> = {
  notifyComments: 'notify_comments',
  notifyReplies: 'notify_replies',
  notifyReactions: 'notify_reactions',
  notifyJoinRequests: 'notify_join_requests',
  notifyJoinAccepted: 'notify_join_accepted',
  notifyCommunityActivity: 'notify_community_activity',
  notifyTrends: 'notify_trends',
  notifyEvents: 'notify_events',
  quietHoursStart: 'quiet_hours_start',
  quietHoursEnd: 'quiet_hours_end',
  interestTags: 'interest_tags_json',
  defaultIdentityMode: 'default_identity_mode',
  allowLocationRecommendations: 'allow_location_recommendations',
  showUniversityBadge: 'show_university_badge',
};

function publicUser(user: FirebaseUserRecord) {
  return {
    id: user.id,
    username: user.username,
    display_name: user.displayName,
    pseudonym: user.pseudonym,
    email: user.email,
    avatar_url: user.avatarUrl,
    bio: user.bio,
    municipality_id: user.municipalityId,
    barrio_id: user.barrioId,
    university_id: user.universityId,
    profile_visibility: user.profileVisibility,
    status: user.status,
    onboarding_completed: user.onboardingCompleted,
    created_at: user.createdAt,
    adminRoles: user.adminRoles,
    isAdmin: user.adminRoles.length > 0,
  };
}

export function createFirebaseApp(options: FirebaseAppOptions) {
  const app = new Hono<{ Variables: FirebaseVariables }>();

  app.onError((error, c) => {
    if (error instanceof FirebaseContentError) {
      return c.json(
        {
          error: {
            code: error.code,
            message: error.message,
            requestId: c.get('requestId'),
          },
        },
        error.status
      );
    }

    console.error('Unhandled Firebase API error', {
      requestId: c.get('requestId'),
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
    return c.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Error interno del servidor',
          requestId: c.get('requestId'),
        },
      },
      500
    );
  });

  app.use(
    '*',
    cors({
      origin: (options.corsOrigins || '*') === '*'
        ? '*'
        : (origin) =>
            (options.corsOrigins || '')
              .split(',')
              .map((item) => item.trim())
              .includes(origin)
              ? origin
              : '',
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      maxAge: 86400,
    })
  );

  app.use('*', async (c, next) => {
    const requestId = `req_${randomUUID()}`;
    c.set('requestId', requestId);
    const forwardedFor = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    const ipHash = forwardedFor
      ? createHash('sha256')
          .update(`${options.analyticsSalt?.() ?? 'rumora'}:${forwardedFor}`)
          .digest('hex')
      : '';
    c.set('ipHash', ipHash);
    c.set('user', null);
    c.set('principal', null);
    c.header('X-Request-Id', requestId);

    const authorization = c.req.header('Authorization');
    if (authorization?.startsWith('Bearer ')) {
      let principal: FirebasePrincipal | null = null;
      try {
        principal = await options.verifyIdToken(authorization.slice(7).trim());
      } catch {
        // Only invalid or revoked ID tokens are treated as unauthenticated.
      }
      if (principal) {
        c.set('principal', principal);
        c.set('user', await options.users.getUser(principal.uid));
      }
    }

    await next();
  });

  app.get('/api/v1/health', (c) =>
    c.json({
      service: 'RUMORA API',
      status: 'ok',
      version: options.apiVersion || '1.0.0',
      environment: options.environment || 'production',
      timestamp: new Date().toISOString(),
    })
  );

  app.get('/api/v1/openapi.json', (c) =>
    c.json({
      openapi: '3.1.0',
      info: { title: 'RUMORA API', version: options.apiVersion || '1.0.0' },
      paths: {
        '/api/v1/auth/firebase': {
          post: {
            summary: 'Provision or retrieve a user using a Firebase Auth ID token',
            security: [{ bearerAuth: [] }],
            responses: { '200': { description: 'Firebase user profile' } },
          },
        },
        '/api/v1/auth/me': {
          get: {
            summary: 'Retrieve the authenticated Firebase user profile',
            security: [{ bearerAuth: [] }],
            responses: { '200': { description: 'Firebase user profile' } },
          },
        },
      },
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
      },
    })
  );

  app.post('/api/v1/auth/firebase', async (c) => {
    const principal = c.get('principal');
    if (!principal) {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Firebase ID token requerido' } }, 401);
    }

    const body = await c.req.json().catch(() => ({}));
    const parsed = firebaseLoginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'BAD_REQUEST', message: 'Datos de inicio de sesión inválidos' } },
        400
      );
    }

    const { user, isNewUser } = await options.users.provisionUser(principal);
    return c.json({ isNewUser, user: publicUser(user) });
  });

  app.get('/api/v1/auth/me', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    const preferences = await options.users.getPreferences(user.uid);
    return c.json({ user: publicUser(user), preferences });
  });

  app.post('/api/v1/auth/logout', async (c) => {
    const principal = c.get('principal');
    if (!principal) {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    if (c.req.query('all') === 'true') {
      await options.authAdmin.revokeRefreshTokens(principal.uid);
      await options.notifications.removeAllDeviceTokens(principal.uid);
    }
    return c.json({ success: true });
  });

  app.delete('/api/v1/auth/account', async (c) => {
    const principal = c.get('principal');
    if (!principal) {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    await options.users.anonymizeAccount(principal.uid);
    try {
      await options.authAdmin.deleteUser(principal.uid);
    } catch (error) {
      if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
    }
    return c.json({
      success: true,
      message: 'Tu cuenta ha sido eliminada y tus sesiones han sido revocadas.',
    });
  });

  app.get('/api/v1/locations', async (c) => {
    const typeFilter = c.req.query('type')?.split(',').map((item) => item.trim());
    const parentId = c.req.query('parentId');
    const query = (c.req.query('q') || '').trim().toLowerCase();
    const locations = (await options.locations.listLocations())
      .filter((location) => location.is_active)
      .filter((location) => !typeFilter?.length || typeFilter.includes(location.type))
      .filter((location) => !parentId || location.parent_id === parentId)
      .filter((location) => !query || location.name.toLowerCase().includes(query))
      .sort((left, right) => left.type.localeCompare(right.type) || left.name.localeCompare(right.name));

    c.header('Cache-Control', 'public, max-age=300');
    return c.json({ locations });
  });

  app.post('/api/v1/locations/approximate', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: { code: 'BAD_REQUEST', message: 'Coordenadas inválidas' } }, 400);
    }

    const { lat, lng } = parsed.data;
    const locations = (await options.locations.listLocations()).filter(
      (location) =>
        location.is_active &&
        ['barrio', 'sector', 'municipality'].includes(location.type) &&
        location.approx_lat !== null &&
        location.approx_lng !== null
    );
    const distance = (location: FirebaseLocationRecord) => {
      const radians = Math.PI / 180;
      const dLat = (location.approx_lat! - lat) * radians;
      const dLng = (location.approx_lng! - lng) * radians;
      const value =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat * radians) *
          Math.cos(location.approx_lat! * radians) *
          Math.sin(dLng / 2) ** 2;
      return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
    };

    const nearest = (items: FirebaseLocationRecord[]) =>
      items
        .map((location) => ({ location, distance: distance(location) }))
        .sort((left, right) => left.distance - right.distance)[0] ?? null;
    const nearestMunicipality = nearest(locations.filter((item) => item.type === 'municipality'));
    const nearestBarrio = nearest(locations.filter((item) => ['barrio', 'sector'].includes(item.type)));

    if (!nearestMunicipality || nearestMunicipality.distance > 25) {
      return c.json({
        matched: false,
        message: 'No detectamos un barrio cercano registrado. Puedes seleccionar tu ubicación manualmente.',
        municipality: null,
        barrio: null,
        storedCoordinates: false,
      });
    }

    const parentMunicipality = nearestBarrio?.location.parent_id
      ? locations.find((location) => location.id === nearestBarrio.location.parent_id)
      : undefined;
    return c.json({
      matched: true,
      municipality: parentMunicipality || nearestMunicipality.location,
      barrio: nearestBarrio && nearestBarrio.distance <= 6 ? nearestBarrio.location : null,
      storedCoordinates: false,
    });
  });

  app.patch('/api/v1/users/me', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = profileSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: { code: 'BAD_REQUEST', message: 'Datos de perfil inválidos' } }, 400);
    }

    const locations = await options.locations.listLocations();
    const allowedTypes = [
      [parsed.data.municipalityId, ['municipality']],
      [parsed.data.barrioId, ['barrio', 'sector']],
      [parsed.data.universityId, ['university']],
    ] as const;
    for (const [locationId, expectedTypes] of allowedTypes) {
      if (
        locationId &&
        !locations.some(
          (location) =>
            location.id === locationId &&
            location.is_active &&
            expectedTypes.includes(location.type as never)
        )
      ) {
        return c.json(
          { error: { code: 'BAD_REQUEST', message: `Ubicación inválida: ${locationId}` } },
          400
        );
      }
    }

    try {
      const updated = await options.users.updateUser(user.uid, parsed.data);
      return c.json({ user: publicUser(updated) });
    } catch (error) {
      if (error instanceof Error && error.message === 'USERNAME_TAKEN') {
        return c.json({ error: { code: 'CONFLICT', message: 'Ese nombre de usuario ya está en uso' } }, 409);
      }
      throw error;
    }
  });

  app.patch('/api/v1/users/me/preferences', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = preferencesSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: { code: 'BAD_REQUEST', message: 'Preferencias inválidas' } }, 400);
    }
    const updates: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(parsed.data)) {
      if (value === undefined) continue;
      const field = preferenceFields[key]!;
      updates[field] =
        key === 'interestTags'
          ? JSON.stringify((value as string[]).map((tag) => tag.toLowerCase()))
          : typeof value === 'boolean'
            ? Number(value)
            : value;
    }
    const preferences = await options.users.updatePreferences(user.uid, updates);
    return c.json({ preferences });
  });

  app.get('/api/v1/notifications', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') || 25)));
    const result = await options.notifications.listNotifications(
      user.uid,
      limit,
      c.req.query('unreadOnly') === 'true'
    );
    return c.json(result);
  });

  app.post('/api/v1/notifications/read-all', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    await options.notifications.markAllNotificationsRead(user.uid);
    return c.json({ success: true });
  });

  app.post('/api/v1/notifications/:id/read', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    await options.notifications.markNotificationRead(user.uid, c.req.param('id'));
    return c.json({ success: true });
  });

  app.post('/api/v1/notifications/device-tokens', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        token: z.string().min(20).max(500),
        platform: z.enum(['android', 'ios']),
      })
      .safeParse(body);
    if (!parsed.success) {
      return c.json({ error: { code: 'BAD_REQUEST', message: 'Token FCM inválido' } }, 400);
    }
    await options.notifications.registerDeviceToken(user.uid, parsed.data.token, parsed.data.platform);
    return c.json({ registered: true });
  });

  app.delete('/api/v1/notifications/device-tokens/:token', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    await options.notifications.removeDeviceToken(
      user.uid,
      decodeURIComponent(c.req.param('token'))
    );
    return c.json({ deleted: true });
  });

  app.post('/api/v1/posts', async (c) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    if (user.status === 'muted') {
      return c.json({ error: { code: 'FORBIDDEN', message: 'Tu cuenta está silenciada temporalmente' } }, 403);
    }
    if (user.status !== 'active') {
      return c.json({ error: { code: 'FORBIDDEN', message: 'Tu cuenta no puede publicar' } }, 403);
    }
    const parsed = createPostSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: { code: 'BAD_REQUEST', message: 'Datos de publicación inválidos' } }, 400);
    }
    const input = parsed.data;
    const risk = assessContentRisk(`${input.title ?? ''} ${input.content}`);
    if (risk.action === 'block') {
      return c.json({ error: { code: 'BAD_REQUEST', message: risk.reason || 'Contenido bloqueado' } }, 400);
    }
    const moderationStatus = risk.action === 'needs_review' ? 'needs_review' : 'active';
    const post = await options.content.createPost(user, input, moderationStatus);
    return c.json({ post, moderationStatus }, 201);
  });

  app.get('/api/v1/posts', async (c) => {
    const limit = Math.min(30, Math.max(1, Number(c.req.query('limit') || 20)));
    const offset = Math.max(0, Number(c.req.query('offset') || 0));
    const result = await options.content.listPosts({
      viewer: c.get('user'),
      limit,
      offset,
      communityId: c.req.query('communityId'),
      postType: c.req.query('postType'),
      username: c.req.query('username'),
    });
    return c.json({ posts: result.posts, limit, offset });
  });

  app.get('/api/v1/posts/media/:key{.+}', async (c) => {
    const key = decodeURIComponent(c.req.param('key'));
    if (key.includes('..') || !key.startsWith('posts/')) {
      return c.json({ error: { code: 'FORBIDDEN', message: 'Ruta de archivo inválida' } }, 403);
    }
    const media = await options.content.getMedia(key);
    if (!media) return c.json({ error: { code: 'NOT_FOUND', message: 'Imagen no encontrada' } }, 404);
    const body = new ArrayBuffer(media.bytes.byteLength);
    new Uint8Array(body).set(media.bytes);
    return new Response(body, {
      headers: {
        'Content-Type': media.contentType,
        'Cache-Control': 'public, max-age=604800, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.get('/api/v1/posts/:id', async (c) => {
    const post = await options.content.getPost(c.req.param('id'), c.get('user'));
    if (!post) return c.json({ error: { code: 'NOT_FOUND', message: 'Publicación no encontrada' } }, 404);
    return c.json({ post });
  });

  app.patch('/api/v1/posts/:id', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    const parsed = updatePostSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: { code: 'BAD_REQUEST', message: 'Datos inválidos' } }, 400);
    if (parsed.data.content !== undefined || parsed.data.title !== undefined) {
      const risk = assessContentRisk(`${parsed.data.title ?? ''} ${parsed.data.content ?? ''}`);
      if (risk.action === 'block') {
        return c.json({ error: { code: 'BAD_REQUEST', message: risk.reason || 'Contenido bloqueado' } }, 400);
      }
    }
    await options.content.updatePost(c.req.param('id'), user.uid, parsed.data);
    return c.json({ updated: true });
  });

  app.delete('/api/v1/posts/:id', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    await options.content.deletePost(
      c.req.param('id'),
      user.uid,
      user.adminRoles.includes('super_admin') || user.adminRoles.includes('global_moderator')
    );
    return c.json({ deleted: true });
  });

  app.post('/api/v1/posts/:id/media', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    let file: ReturnType<typeof validateAndSanitizeImage>;
    try {
      file = validateAndSanitizeImage(await c.req.arrayBuffer());
    } catch (error) {
      if (error instanceof AppError) {
        return c.json({ error: { code: error.code, message: error.message } }, error.status);
      }
      throw error;
    }
    const media = await options.content.uploadPostMedia(c.req.param('id'), user.uid, {
      bytes: file.bytes,
      mimeType: file.mimeType,
      extension: file.ext,
    });
    return c.json({ media }, 201);
  });

  app.get('/api/v1/posts/:postId/comments', async (c) => {
    const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') || 30)));
    const offset = Math.max(0, Number(c.req.query('offset') || 0));
    const comments = await options.content.listComments(
      c.req.param('postId'),
      c.get('user'),
      limit,
      offset
    );
    return c.json({ comments, limit, offset });
  });

  app.post('/api/v1/posts/:postId/comments', async (c) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    if (user.status === 'muted') {
      return c.json({ error: { code: 'FORBIDDEN', message: 'Tu cuenta está silenciada temporalmente' } }, 403);
    }
    if (user.status !== 'active') {
      return c.json({ error: { code: 'FORBIDDEN', message: 'Tu cuenta no puede comentar' } }, 403);
    }
    const parsed = commentSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: { code: 'BAD_REQUEST', message: 'Comentario inválido' } }, 400);
    const risk = assessContentRisk(parsed.data.content);
    if (risk.action === 'block') {
      return c.json({ error: { code: 'BAD_REQUEST', message: risk.reason || 'Comentario bloqueado' } }, 400);
    }
    const result = await options.content.createComment(c.req.param('postId'), user, parsed.data);
    if (result.notification) await options.notificationService.dispatch(result.notification);
    return c.json({ comment: result.comment }, 201);
  });

  app.patch('/api/v1/comments/:id', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    const parsed = z.object({ content: z.string().min(1).max(2000) }).safeParse(
      await c.req.json().catch(() => null)
    );
    if (!parsed.success) return c.json({ error: { code: 'BAD_REQUEST', message: 'Contenido inválido' } }, 400);
    const risk = assessContentRisk(parsed.data.content);
    if (risk.action === 'block') {
      return c.json({ error: { code: 'BAD_REQUEST', message: risk.reason || 'Contenido bloqueado' } }, 400);
    }
    await options.content.updateComment(c.req.param('id'), user.uid, parsed.data.content.trim());
    return c.json({ updated: true });
  });

  app.delete('/api/v1/comments/:id', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    await options.content.deleteComment(c.req.param('id'), user.uid, user.adminRoles.length > 0);
    return c.json({ deleted: true });
  });

  app.post('/api/v1/reactions', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    const parsed = reactionSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: { code: 'BAD_REQUEST', message: 'Reacción inválida' } }, 400);
    const result = await options.content.react(
      user.uid,
      parsed.data.targetType,
      parsed.data.targetId,
      parsed.data.reactionType
    );
    if (result.notification) await options.notificationService.dispatch(result.notification);
    return c.json(result.response);
  });

  app.delete('/api/v1/reactions', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    const targetType = c.req.query('targetType');
    const targetId = c.req.query('targetId');
    if (!targetId || (targetType !== 'post' && targetType !== 'comment')) {
      return c.json({ error: { code: 'BAD_REQUEST', message: 'targetType y targetId requeridos' } }, 400);
    }
    return c.json(await options.content.removeReaction(user.uid, targetType, targetId));
  });

  app.get('/api/v1/polls/:id', async (c) => {
    const poll = await options.content.getPoll(c.req.param('id'), c.get('user'));
    if (!poll) return c.json({ error: { code: 'NOT_FOUND', message: 'Encuesta no encontrada' } }, 404);
    return c.json({ poll });
  });

  app.post('/api/v1/polls/:id/vote', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    const parsed = z.object({ optionId: z.string().min(1) }).safeParse(
      await c.req.json().catch(() => null)
    );
    if (!parsed.success) return c.json({ error: { code: 'BAD_REQUEST', message: 'Opción de voto requerida' } }, 400);
    return c.json({ poll: await options.content.votePoll(c.req.param('id'), user.uid, parsed.data.optionId) });
  });

  app.post('/api/v1/polls/:id/close', async (c) => {
    const user = c.get('user');
    if (!user || user.status !== 'active') {
      return c.json({ error: { code: 'UNAUTHORIZED', message: 'Autenticación requerida' } }, 401);
    }
    return c.json({
      poll: await options.content.closePoll(c.req.param('id'), user.uid, user.adminRoles.length > 0),
    });
  });

  app.get('/api/v1/feed', async (c) => {
    const tab = (c.req.query('tab') || 'top').toLowerCase();
    const period = (c.req.query('period') || 'week').toLowerCase();
    const limit = Math.min(30, Math.max(1, Number(c.req.query('limit') || 20)));
    const offset = Math.max(0, Number(c.req.query('offset') || 0));
    return c.json(await options.content.getFeed(c.get('user'), tab, period, limit, offset, {
      municipalityId: c.req.query('municipalityId') || null,
      barrioId: c.req.query('barrioId') || null,
      universityId: c.req.query('universityId') || null,
      anonymousId: c.get('ipHash') || c.get('requestId'),
    }));
  });

  app.notFound((c) =>
    c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: `Ruta no encontrada: ${c.req.method} ${c.req.path}`,
          requestId: c.get('requestId'),
        },
      },
      404
    )
  );

  app.onError((error, c) => {
    if (error instanceof AppError) {
      return c.json(
        {
          error: {
            code: error.code,
            message: error.message,
            details: error.details,
            requestId: c.get('requestId'),
          },
        },
        error.status
      );
    }
    if (error instanceof FirebaseContentError) {
      return c.json(
        {
          error: {
            code: error.code,
            message: error.message,
            requestId: c.get('requestId'),
          },
        },
        error.status
      );
    }
    return c.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Error interno del servidor',
          requestId: c.get('requestId'),
        },
      },
      500
    );
  });

  return app;
}
