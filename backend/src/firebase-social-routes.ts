import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';
import seededLocations from './data/locations-seed.json';
import { FirebaseContentError, type FirebaseUserRecord } from './firebase-app';
import type { FirebaseNotificationDispatcher } from './firebase-notifications';

type SocialVariables = {
  user: FirebaseUserRecord | null;
  requestId: string;
  ipHash: string;
};
type SocialEnv = { Variables: SocialVariables };
type Doc = Record<string, unknown> & { id: string };
type CommunityMember = { role: string; status: string };

class SocialRouteError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409,
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
  }
}

function fail(
  status: SocialRouteError['status'],
  code: string,
  message: string,
  details?: unknown
): never {
  throw new SocialRouteError(status, code, message, details);
}
function badRequest(message: string, details?: unknown): never {
  return fail(400, 'BAD_REQUEST', message, details);
}
function forbidden(message: string): never {
  return fail(403, 'FORBIDDEN', message);
}
function notFound(message: string): never {
  return fail(404, 'NOT_FOUND', message);
}
function conflict(message: string): never {
  return fail(409, 'CONFLICT', message);
}

const createCommunitySchema = z.object({
  name: z.string().trim().min(3).max(60),
  description: z.string().max(500).default(''),
  avatarUrl: z.string().url().max(500).nullable().optional(),
  category: z.string().min(2).max(40).default('general'),
  municipalityId: z.string().nullable().optional(),
  barrioId: z.string().nullable().optional(),
  universityId: z.string().nullable().optional(),
  visibility: z.enum(['public', 'private']).default('public'),
  membershipMode: z.enum(['open', 'approval']).default('open'),
  rules: z.array(z.string().min(2).max(200)).max(15).default([]),
});
const updateCommunitySchema = createCommunitySchema.partial();

const timestamp = () => new Date().toISOString();
const documentId = (prefix: string) => `${prefix}_${randomUUID().replace(/-/g, '')}`;
const pairId = (...parts: string[]) => parts.map(encodeURIComponent).join('__');
const asBool = (value: unknown) => value === true || value === 1;
const parseArray = <T>(value: unknown, fallback: T[] = []): T[] => {
  if (Array.isArray(value)) return value as T[];
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as T[]) : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
};
const slugify = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
const normalizedUser = (value: unknown) =>
  (value && typeof value === 'object' ? value : {}) as Partial<FirebaseUserRecord> &
    Record<string, unknown>;

async function allDocs(firestore: Firestore, collection: string): Promise<Doc[]> {
  const snapshot = await firestore.collection(collection).limit(1000).get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

async function findByField(
  firestore: Firestore,
  collection: string,
  field: string,
  value: unknown
): Promise<Doc[]> {
  const snapshot = await firestore.collection(collection).where(field, '==', value).limit(1000).get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

async function getDoc(firestore: Firestore, collection: string, id: string): Promise<Doc | null> {
  const snapshot = await firestore.collection(collection).doc(id).get();
  return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
}

async function userById(firestore: Firestore, id: string) {
  const user = await getDoc(firestore, 'users', id);
  return user && user.status !== 'deleted' && !user.deleted_at ? user : null;
}

async function communityByKey(firestore: Firestore, key: string): Promise<Doc | null> {
  const direct = await getDoc(firestore, 'communities', key);
  if (direct && !direct.deleted_at) return direct;
  const matches = (await findByField(firestore, 'communities', 'slug', key))
    .filter((community) => !community.deleted_at);
  return matches[0] ?? null;
}

async function membership(
  firestore: Firestore,
  communityId: string,
  userId: string
): Promise<CommunityMember | null> {
  const direct = await getDoc(firestore, 'community_members', pairId(communityId, userId));
  if (direct) return direct as unknown as CommunityMember;
  const members = await findByField(firestore, 'community_members', 'community_id', communityId);
  const found = members.find((member) => member.user_id === userId);
  return found ? (found as unknown as CommunityMember) : null;
}

async function isBlocked(firestore: Firestore, blockerId: string, blockedId: string) {
  const direct = await getDoc(firestore, 'user_blocks', pairId(blockerId, blockedId));
  if (direct) return true;
  const blocks = await findByField(firestore, 'user_blocks', 'blocker_id', blockerId);
  return blocks.some((block) => block.blocked_id === blockedId);
}

async function hasCommunityAccess(
  firestore: Firestore,
  communityId: string | null,
  viewer: FirebaseUserRecord | null
) {
  if (!communityId) return true;
  const community = await getDoc(firestore, 'communities', communityId);
  if (!community || community.deleted_at) return false;
  if (community.visibility !== 'private' || (viewer?.adminRoles.length ?? 0) > 0) return true;
  if (!viewer) return false;
  return (await membership(firestore, communityId, viewer.id))?.status === 'active';
}

async function decodeBody(c: Context<SocialEnv>): Promise<unknown> {
  return c.req.json().catch(() => null);
}

function requireUser(c: Context<SocialEnv>): FirebaseUserRecord {
  const user = c.get('user');
  if (!user) throw new SocialRouteError(401, 'UNAUTHORIZED', 'Autenticación requerida');
  return user;
}

function activeCommunity(community: Doc | null): Doc {
  if (!community || community.deleted_at) throw new SocialRouteError(404, 'NOT_FOUND', 'Comunidad no encontrada');
  return community;
}

function parseOrThrow<S extends z.ZodTypeAny>(
  schema: S,
  input: unknown,
  message: string
): z.infer<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new SocialRouteError(400, 'BAD_REQUEST', message, parsed.error.flatten());
  }
  return parsed.data;
}

function communityResponse(community: Doc, extra: Record<string, unknown> = {}) {
  return {
    ...community,
    rules: parseArray(community.rules_json),
    isAbandoned: asBool(community.is_abandoned),
    ...extra,
  };
}

function publicPostShape(
  post: Doc,
  viewer: FirebaseUserRecord | null,
  community?: Doc | null,
  locations: { municipality_name: unknown; barrio_name: unknown; university_name: unknown } = {
    municipality_name: null,
    barrio_name: null,
    university_name: null,
  }
) {
  const identity = String(post.identity_mode || 'public');
  const author = normalizedUser(post.author_profile);
  const isMine = viewer?.id === post.author_id;
  const hidden = identity === 'anonymous' || identity === 'pseudonym';
  return {
    id: post.id,
    postType: post.post_type,
    title: post.title ?? null,
    content: post.content,
    author: hidden
      ? {
          identityMode: identity,
          displayName:
            identity === 'anonymous'
              ? post.anonymous_alias || 'Anónimo'
              : author.pseudonym || 'Un vecino',
          username: null,
          avatarUrl: null,
          authorId: null,
          isAnonymous: identity === 'anonymous',
        }
      : {
          identityMode: 'public',
          displayName: author.displayName || author.display_name || author.username || 'Usuario',
          username: author.username || null,
          avatarUrl: author.avatarUrl || author.avatar_url || null,
          authorId: post.author_id ?? null,
          isAnonymous: false,
        },
    isMine,
    community: post.community_id
      ? {
          id: post.community_id,
          name: community?.name ?? post.community_name ?? null,
          slug: community?.slug ?? post.community_slug ?? null,
        }
      : null,
    location: {
      municipalityId: post.municipality_id ?? null,
      municipalityName: locations.municipality_name,
      barrioId: post.barrio_id ?? null,
      barrioName: locations.barrio_name,
      universityId: post.university_id ?? null,
      universityName: locations.university_name,
    },
    reactionCount: Number(post.reaction_count || 0),
    upvoteCount: Number(post.upvote_count || 0),
    commentCount: Number(post.comment_count || 0),
    uniqueInteractorCount: Number(post.unique_interactor_count || 0),
    tags: parseArray(post.tags),
    media: parseArray(post.media),
    eventAt: post.event_at ?? null,
    editedAt: post.edited_at ?? null,
    createdAt: post.created_at,
  };
}

async function postLocationNames(firestore: Firestore, post: Doc) {
  const [municipality, barrio, university] = await Promise.all(
    [post.municipality_id, post.barrio_id, post.university_id].map((id) =>
      id ? getDoc(firestore, 'locations', String(id)) : null
    )
  );
  return {
    municipality_name: municipality?.name ?? null,
    barrio_name: barrio?.name ?? null,
    university_name: university?.name ?? null,
  };
}

export function createFirebaseSocialRoutes(
  firestore: Firestore,
  notificationService: FirebaseNotificationDispatcher
) {
  const router = new Hono<SocialEnv>();
  const communities = firestore.collection('communities');
  const members = firestore.collection('community_members');
  const follows = firestore.collection('follows');
  const blocks = firestore.collection('user_blocks');
  const now = timestamp;

  router.onError((error, c) => {
    if (error instanceof SocialRouteError) {
      return c.json(
        {
          error: {
            code: error.code,
            message: error.message,
            ...(error.details === undefined ? {} : { details: error.details }),
            requestId: c.get('requestId'),
          },
        },
        error.status
      );
    }
    if (error instanceof FirebaseContentError) {
      return c.json(
        {
          error: { code: error.code, message: error.message, requestId: c.get('requestId') },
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

  // Community discovery, creation, and membership management.
  router.get('/communities', async (c) => {
    const viewer = c.get('user');
    const q = (c.req.query('q') || '').trim().toLowerCase();
    const municipalityId = c.req.query('municipalityId');
    const universityId = c.req.query('universityId');
    const category = c.req.query('category');
    const mineOnly = c.req.query('mine') === 'true';
    const limit = Math.min(40, Math.max(1, Number(c.req.query('limit') || 20)));
    const offset = Math.max(0, Number(c.req.query('offset') || 0));
    if (!Number.isFinite(limit) || !Number.isFinite(offset)) badRequest('Paginación inválida');

    const all = (await allDocs(firestore, 'communities'))
      .filter((community) => !community.deleted_at)
      .filter((community) => !q || `${community.name || ''} ${community.description || ''}`.toLowerCase().includes(q))
      .filter((community) => !municipalityId || community.municipality_id === municipalityId)
      .filter((community) => !universityId || community.university_id === universityId)
      .filter((community) => !category || community.category === category);
    const visible: Doc[] = [];
    for (const community of all) {
      const member = viewer ? await membership(firestore, community.id, viewer.id) : null;
      if (community.visibility === 'private' && !member && (viewer?.adminRoles.length ?? 0) === 0) continue;
      if (mineOnly && (!viewer || member?.status !== 'active')) continue;
      visible.push(community);
    }
    visible.sort(
      (a, b) =>
        Number(b.member_count || 0) - Number(a.member_count || 0) ||
        String(b.created_at || '').localeCompare(String(a.created_at || ''))
    );
    const page = visible.slice(offset, offset + limit);
    const results = await Promise.all(
      page.map(async (community) => {
        const [municipality, barrio, university, myMembership] = await Promise.all([
          community.municipality_id
            ? getDoc(firestore, 'locations', String(community.municipality_id))
            : null,
          community.barrio_id ? getDoc(firestore, 'locations', String(community.barrio_id)) : null,
          community.university_id
            ? getDoc(firestore, 'locations', String(community.university_id))
            : null,
          viewer ? membership(firestore, community.id, viewer.id) : null,
        ]);
        return communityResponse(community, {
          municipality_name: municipality?.name ?? null,
          barrio_name: barrio?.name ?? null,
          university_name: university?.name ?? null,
          my_role: myMembership?.role ?? null,
          my_membership_status: myMembership?.status ?? null,
        });
      })
    );
    return c.json({ communities: results });
  });

  router.post('/communities', async (c) => {
    const user = requireUser(c);
    const data = parseOrThrow(createCommunitySchema, await decodeBody(c), 'Datos de comunidad inválidos');
    const baseSlug = slugify(data.name) || 'comunidad';
    const taken = (await findByField(firestore, 'communities', 'slug', baseSlug))
      .some((community) => !community.deleted_at);
    const slug = taken ? `${baseSlug}-${Math.floor(100 + Math.random() * 900)}` : baseSlug;
    const id = documentId('com');
    const memberId = pairId(id, user.id);
    const createdAt = now();
    const community = {
      id,
      slug,
      name: data.name,
      description: data.description?.trim() ?? '',
      avatar_url: data.avatarUrl ?? null,
      category: data.category,
      municipality_id: data.municipalityId ?? 'loc_bucaramanga',
      barrio_id: data.barrioId ?? null,
      university_id: data.universityId ?? null,
      visibility: data.visibility,
      membership_mode: data.membershipMode,
      rules_json: JSON.stringify(data.rules),
      owner_id: user.id,
      member_count: 1,
      post_count: 0,
      is_abandoned: false,
      created_at: createdAt,
      updated_at: createdAt,
    };
    await firestore.runTransaction(async (transaction) => {
      transaction.create(communities.doc(id), community);
      transaction.create(members.doc(memberId), {
        id: memberId,
        community_id: id,
        user_id: user.id,
        role: 'owner',
        status: 'active',
        joined_at: createdAt,
        created_at: createdAt,
      });
      transaction.set(follows.doc(pairId(user.id, 'community', id)), {
        follower_id: user.id,
        target_type: 'community',
        target_id: id,
        created_at: createdAt,
      });
    });
    return c.json({ community: communityResponse(community) }, 201);
  });

  router.get('/communities/:idOrSlug', async (c) => {
    const community = await communityByKey(firestore, c.req.param('idOrSlug'));
    if (!community) throw new SocialRouteError(404, 'NOT_FOUND', 'Comunidad no encontrada');
    const viewer = c.get('user');
    const myMembership = viewer ? await membership(firestore, community.id, viewer.id) : null;
    const [municipality, barrio, university, owner] = await Promise.all([
      community.municipality_id
        ? getDoc(firestore, 'locations', String(community.municipality_id))
        : null,
      community.barrio_id ? getDoc(firestore, 'locations', String(community.barrio_id)) : null,
      community.university_id
        ? getDoc(firestore, 'locations', String(community.university_id))
        : null,
      community.owner_id ? userById(firestore, String(community.owner_id)) : null,
    ]);
    const canAccessContent =
      community.visibility !== 'private' ||
      myMembership?.status === 'active' ||
      (viewer?.adminRoles.length ?? 0) > 0;
    return c.json({
      community: communityResponse(community, {
        municipality_name: municipality?.name ?? null,
        barrio_name: barrio?.name ?? null,
        university_name: university?.name ?? null,
        owner_username: owner?.username ?? null,
        owner_display_name: owner?.displayName ?? null,
        myRole: myMembership?.role ?? null,
        myMembershipStatus: myMembership?.status ?? null,
        canAccessContent,
      }),
    });
  });

  router.patch('/communities/:id', async (c) => {
    const user = requireUser(c);
    const community = activeCommunity(await getDoc(firestore, 'communities', c.req.param('id')));
    const myMembership = await membership(firestore, community.id, user.id);
    if (myMembership?.role !== 'owner' && !user.adminRoles.includes('super_admin')) {
      forbidden('Solo el propietario de la comunidad puede editar su configuración');
    }
    const data = parseOrThrow(updateCommunitySchema, await decodeBody(c), 'Datos inválidos');
    const updates: Record<string, unknown> = { updated_at: now() };
    const map: Array<[keyof typeof data, string]> = [
      ['name', 'name'],
      ['description', 'description'],
      ['avatarUrl', 'avatar_url'],
      ['category', 'category'],
      ['municipalityId', 'municipality_id'],
      ['barrioId', 'barrio_id'],
      ['universityId', 'university_id'],
      ['visibility', 'visibility'],
      ['membershipMode', 'membership_mode'],
    ];
    for (const [source, target] of map) {
      const value = data[source];
      if (value !== undefined) updates[target] = source === 'name' || source === 'description' ? String(value).trim() : value;
    }
    if (data.rules !== undefined) updates.rules_json = JSON.stringify(data.rules);
    await communities.doc(community.id).update(updates);
    return c.json({ community: { ...community, ...updates } });
  });

  router.delete('/communities/:id', async (c) => {
    const user = requireUser(c);
    const community = activeCommunity(await getDoc(firestore, 'communities', c.req.param('id')));
    const myMembership = await membership(firestore, community.id, user.id);
    if (myMembership?.role !== 'owner' && !user.adminRoles.includes('super_admin')) {
      forbidden('Solo el propietario o un administrador global puede eliminar esta comunidad');
    }
    await communities.doc(community.id).update({ deleted_at: now(), updated_at: now() });
    await firestore.collection('audit_logs').doc(documentId('aud')).set({
      actor_id: user.id,
      action: 'community_deleted',
      target_type: 'community',
      target_id: community.id,
      metadata_json: '{}',
      ip_hash: c.get('ipHash'),
      created_at: now(),
    });
    return c.json({ deleted: true });
  });

  router.post('/communities/:id/join', async (c) => {
    const user = requireUser(c);
    const community = activeCommunity(await getDoc(firestore, 'communities', c.req.param('id')));
    const data = parseOrThrow(
      z.object({ message: z.string().max(300).optional() }),
      (await decodeBody(c)) ?? {},
      'Mensaje de solicitud inválido'
    );
    const ref = members.doc(pairId(community.id, user.id));
    const existing = await membership(firestore, community.id, user.id);
    if (existing?.status === 'banned') forbidden('Has sido restringido de participar en esta comunidad');
    if (existing?.status === 'active') return c.json({ status: 'active', alreadyMember: true });
    const status = community.membership_mode === 'approval' ? 'pending' : 'active';
    const createdAt = now();
    await ref.set(
      {
        id: ref.id,
        community_id: community.id,
        user_id: user.id,
        role: 'member',
        status,
        request_message: data.message ?? null,
        joined_at: createdAt,
        updated_at: createdAt,
      },
      { merge: true }
    );
    if (status === 'active') {
      await communities.doc(community.id).update({
        member_count: Number(community.member_count || 0) + (existing?.status === 'active' ? 0 : 1),
      });
      await follows.doc(pairId(user.id, 'community', community.id)).set({
        follower_id: user.id,
        target_type: 'community',
        target_id: community.id,
        created_at: createdAt,
      });
    } else if (community.owner_id) {
      await notificationService.dispatch({
        userId: String(community.owner_id),
        type: 'join_request',
        title: `Solicitud en ${String(community.name || 'la comunidad')}`,
        body: `@${user.username} solicitó unirse a tu comunidad`,
        data: { communityId: community.id, applicantUserId: user.id },
        dedupKey: `join_req:${community.id}:${user.id}`,
      });
    }
    return c.json({ status });
  });

  router.get('/communities/:id/requests', async (c) => {
    const user = requireUser(c);
    const communityId = c.req.param('id');
    const myMembership = await membership(firestore, communityId, user.id);
    if (
      !myMembership ||
      myMembership.status !== 'active' ||
      (myMembership.role !== 'owner' && myMembership.role !== 'moderator')
    ) {
      forbidden('Solo propietarios y moderadores pueden ver las solicitudes');
    }
    const pending = (await findByField(firestore, 'community_members', 'community_id', communityId))
      .filter((member) => member.status === 'pending')
      .sort((a, b) => String(a.updated_at || '').localeCompare(String(b.updated_at || '')));
    const requests = await Promise.all(
      pending.map(async (member) => {
        const userRecord = await userById(firestore, String(member.user_id || ''));
        return {
          user_id: member.user_id,
          request_message: member.request_message ?? null,
          requested_at: member.updated_at ?? member.created_at ?? null,
          username: userRecord?.username ?? null,
          display_name: userRecord?.displayName ?? null,
          avatar_url: userRecord?.avatarUrl ?? null,
        };
      })
    );
    return c.json({ requests });
  });

  router.post('/communities/:id/requests/:userId/review', async (c) => {
    const reviewer = requireUser(c);
    const communityId = c.req.param('id');
    const applicantId = c.req.param('userId');
    const decision = parseOrThrow(
      z.object({ decision: z.enum(['approve', 'reject']) }),
      await decodeBody(c),
      'Decisión debe ser approve o reject'
    );
    const myMembership = await membership(firestore, communityId, reviewer.id);
    if (
      !myMembership ||
      myMembership.status !== 'active' ||
      (myMembership.role !== 'owner' && myMembership.role !== 'moderator')
    ) {
      forbidden('No autorizado para revisar solicitudes');
    }
    const applicant = await membership(firestore, communityId, applicantId);
    if (!applicant || applicant.status !== 'pending') notFound('Solicitud pendiente no encontrada');
    const status = decision.decision === 'approve' ? 'active' : 'rejected';
    await members.doc(pairId(communityId, applicantId)).set(
      { status, reviewed_by: reviewer.id, updated_at: now() },
      { merge: true }
    );
    if (status === 'active') {
      const community = activeCommunity(await getDoc(firestore, 'communities', communityId));
      await communities.doc(communityId).update({ member_count: Number(community.member_count || 0) + 1 });
      await follows.doc(pairId(applicantId, 'community', communityId)).set({
        follower_id: applicantId,
        target_type: 'community',
        target_id: communityId,
        created_at: now(),
      });
      await notificationService.dispatch({
        userId: applicantId,
        type: 'join_accepted',
        title: 'Solicitud aceptada',
        body: `Ya eres miembro de ${String(community.name || 'la comunidad')}`,
        data: { communityId },
        dedupKey: `join_acc:${communityId}:${applicantId}`,
      });
    }
    return c.json({ status });
  });

  router.post('/communities/:id/invites', async (c) => {
    const user = requireUser(c);
    const community = activeCommunity(await getDoc(firestore, 'communities', c.req.param('id')));
    const myMembership = await membership(firestore, community.id, user.id);
    if (!myMembership || myMembership.status !== 'active') forbidden('Debes ser miembro activo para invitar');
    const data = parseOrThrow(
      z.object({ inviteeUserId: z.string().optional() }),
      (await decodeBody(c)) ?? {},
      'Invitación inválida'
    );
    const inviteId = documentId('inv');
    const inviteCode = randomUUID().replace(/-/g, '').slice(0, 16);
    const createdAt = now();
    await firestore.collection('community_invites').doc(inviteId).set({
      id: inviteId,
      community_id: community.id,
      inviter_id: user.id,
      invitee_id: data.inviteeUserId ?? null,
      invite_code: inviteCode,
      status: 'pending',
      created_at: createdAt,
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
    return c.json({ inviteId, inviteCode }, 201);
  });

  router.post('/communities/invites/:code/accept', async (c) => {
    const user = requireUser(c);
    const code = c.req.param('code');
    const invite = (await findByField(firestore, 'community_invites', 'invite_code', code)).find(
      (item) =>
        item.status === 'pending' &&
        new Date(String(item.expires_at || 0)).getTime() > Date.now()
    );
    if (!invite) throw new SocialRouteError(404, 'NOT_FOUND', 'Invitación inválida o expirada');
    if (invite.invitee_id && invite.invitee_id !== user.id) forbidden('Esta invitación está asignada a otro usuario');
    const communityId = String(invite.community_id);
    const community = activeCommunity(await getDoc(firestore, 'communities', communityId));
    const existing = await membership(firestore, communityId, user.id);
    if (existing?.status === 'banned') forbidden('Has sido restringido de participar en esta comunidad');
    const createdAt = now();
    await firestore.runTransaction(async (transaction) => {
      transaction.set(
        members.doc(pairId(communityId, user.id)),
        {
          id: pairId(communityId, user.id),
          community_id: communityId,
          user_id: user.id,
          role: 'member',
          status: 'active',
          joined_at: createdAt,
          updated_at: createdAt,
        },
        { merge: true }
      );
      transaction.update(communities.doc(communityId), {
        member_count: Number(community.member_count || 0) + (existing?.status === 'active' ? 0 : 1),
      });
      transaction.update(firestore.collection('community_invites').doc(invite.id), {
        status: 'accepted',
      });
    });
    return c.json({ joined: true, communityId });
  });

  router.post('/communities/:id/moderators/:userId', async (c) => {
    const user = requireUser(c);
    const communityId = c.req.param('id');
    const targetId = c.req.param('userId');
    const mine = await membership(firestore, communityId, user.id);
    if (mine?.role !== 'owner') forbidden('Solo el propietario puede designar moderadores');
    const target = await membership(firestore, communityId, targetId);
    if (!target || target.status !== 'active') badRequest('El usuario debe ser miembro activo de la comunidad');
    await members.doc(pairId(communityId, targetId)).set({ role: 'moderator', updated_at: now() }, { merge: true });
    return c.json({ userId: targetId, role: 'moderator' });
  });

  router.delete('/communities/:id/moderators/:userId', async (c) => {
    const user = requireUser(c);
    const communityId = c.req.param('id');
    const targetId = c.req.param('userId');
    const mine = await membership(firestore, communityId, user.id);
    if (mine?.role !== 'owner') forbidden('Solo el propietario puede retirar moderadores');
    const target = await membership(firestore, communityId, targetId);
    if (target?.role === 'moderator') {
      await members.doc(pairId(communityId, targetId)).set({ role: 'member', updated_at: now() }, { merge: true });
    }
    return c.json({ userId: targetId, role: 'member' });
  });

  router.post('/communities/:id/transfer-ownership', async (c) => {
    const user = requireUser(c);
    const communityId = c.req.param('id');
    const data = parseOrThrow(z.object({ newOwnerId: z.string().min(1) }), await decodeBody(c), 'newOwnerId requerido');
    const mine = await membership(firestore, communityId, user.id);
    if (mine?.role !== 'owner') forbidden('Solo el propietario actual puede transferir la propiedad');
    const targetId = data.newOwnerId;
    const target = await membership(firestore, communityId, targetId);
    if (!target || target.status !== 'active') badRequest('El nuevo propietario debe ser miembro activo de la comunidad');
    const community = activeCommunity(await getDoc(firestore, 'communities', communityId));
    const at = now();
    await firestore.runTransaction(async (transaction) => {
      transaction.update(communities.doc(communityId), {
        owner_id: targetId,
        is_abandoned: false,
        updated_at: at,
      });
      transaction.set(members.doc(pairId(communityId, user.id)), { role: 'moderator', updated_at: at }, { merge: true });
      transaction.set(members.doc(pairId(communityId, targetId)), { role: 'owner', updated_at: at }, { merge: true });
    });
    return c.json({ transferred: true, newOwnerId: targetId });
  });

  router.post('/communities/:id/leave', async (c) => {
    const user = requireUser(c);
    const communityId = c.req.param('id');
    const mine = await membership(firestore, communityId, user.id);
    if (!mine || mine.status !== 'active') badRequest('No eres miembro activo de esta comunidad');
    const community = activeCommunity(await getDoc(firestore, 'communities', communityId));
    const at = now();
    const batch = firestore.batch();
    batch.set(
      members.doc(pairId(communityId, user.id)),
      { status: 'left', role: 'member', updated_at: at },
      { merge: true }
    );
    batch.delete(follows.doc(pairId(user.id, 'community', communityId)));
    const activeCount = Math.max(0, Number(community.member_count || 0) - 1);
    const updates: Record<string, unknown> = { member_count: activeCount, updated_at: at };
    if (mine.role === 'owner') {
      const activeMembers = (await findByField(firestore, 'community_members', 'community_id', communityId))
        .filter((member) => member.user_id !== user.id && member.status === 'active')
        .sort(
          (a, b) =>
            (a.role === 'moderator' ? 0 : 1) - (b.role === 'moderator' ? 0 : 1) ||
            String(a.joined_at || '').localeCompare(String(b.joined_at || ''))
        );
      const successor = activeMembers[0];
      if (successor) {
        updates.owner_id = successor.user_id;
        updates.is_abandoned = false;
        batch.set(members.doc(pairId(communityId, String(successor.user_id))), { role: 'owner' }, { merge: true });
      } else {
        updates.is_abandoned = true;
      }
    }
    batch.update(communities.doc(communityId), updates);
    await batch.commit();
    return c.json({ left: true });
  });

  router.post('/communities/:id/claim', async (c) => {
    const user = requireUser(c);
    const community = activeCommunity(await getDoc(firestore, 'communities', c.req.param('id')));
    if (!asBool(community.is_abandoned)) conflict('Esta comunidad ya tiene propietario activo');
    const existing = await membership(firestore, community.id, user.id);
    const at = now();
    await firestore.runTransaction(async (transaction) => {
      transaction.update(communities.doc(community.id), {
        owner_id: user.id,
        is_abandoned: false,
        member_count: Number(community.member_count || 0) + (existing?.status === 'active' ? 0 : 1),
        updated_at: at,
      });
      transaction.set(
        members.doc(pairId(community.id, user.id)),
        {
          id: pairId(community.id, user.id),
          community_id: community.id,
          user_id: user.id,
          role: 'owner',
          status: 'active',
          joined_at: at,
          updated_at: at,
        },
        { merge: true }
      );
    });
    return c.json({ claimed: true });
  });

  router.get('/communities/:id/members', async (c) => {
    const communityId = c.req.param('id');
    const viewer = c.get('user');
    const community = activeCommunity(await getDoc(firestore, 'communities', communityId));
    if (!(await hasCommunityAccess(firestore, communityId, viewer))) forbidden('Esta comunidad es privada');
    const memberDocs = (await findByField(firestore, 'community_members', 'community_id', communityId))
      .filter((member) => member.status === 'active')
      .sort(
        (a, b) =>
          (a.role === 'owner' ? 0 : a.role === 'moderator' ? 1 : 2) -
            (b.role === 'owner' ? 0 : b.role === 'moderator' ? 1 : 2) ||
          String(a.joined_at || '').localeCompare(String(b.joined_at || ''))
      )
      .slice(0, 100);
    const result = await Promise.all(
      memberDocs.map(async (member) => {
        const user = await userById(firestore, String(member.user_id || ''));
        return {
          user_id: member.user_id,
          role: member.role,
          joined_at: member.joined_at ?? null,
          username: user?.username ?? null,
          display_name: user?.displayName ?? null,
          avatar_url: user?.avatarUrl ?? null,
        };
      })
    );
    return c.json({ members: result });
  });

  // User lookup, follow, block, and block-list contracts.
  router.get('/users/search', async (c) => {
    const q = (c.req.query('q') || '').trim();
    const rawLimit = Number(c.req.query('limit') || 15);
    if (!Number.isFinite(rawLimit)) badRequest('Límite inválido');
    const limit = Math.min(25, Math.max(1, rawLimit));
    if (q.length < 2) return c.json({ users: [] });
    const viewer = c.get('user');
    const blockedIds = new Set(
      viewer
        ? (await findByField(firestore, 'user_blocks', 'blocker_id', viewer.id)).map((block) =>
            String(block.blocked_id)
          )
        : []
    );
    const query = q.toLowerCase();
    const results = (await allDocs(firestore, 'users'))
      .filter((user) => !user.deleted_at && user.status === 'active')
      .filter((user) => user.profileVisibility !== 'private' && user.profile_visibility !== 'private')
      .filter((user) => !blockedIds.has(user.id))
      .filter((user) => `${user.username || ''} ${user.displayName || user.display_name || ''}`.toLowerCase().includes(query))
      .sort((a, b) => String(a.username || '').localeCompare(String(b.username || '')))
      .slice(0, limit);
    const usersResult = await Promise.all(
      results.map(async (record) => {
        const municipalityId = record.municipalityId ?? record.municipality_id;
        const universityId = record.universityId ?? record.university_id;
        const [municipality, university] = await Promise.all([
          municipalityId ? getDoc(firestore, 'locations', String(municipalityId)) : null,
          universityId ? getDoc(firestore, 'locations', String(universityId)) : null,
        ]);
        return {
          id: record.id,
          username: record.username,
          display_name: record.displayName ?? record.display_name ?? null,
          avatar_url: record.avatarUrl ?? record.avatar_url ?? null,
          bio: record.bio ?? '',
          municipality_name: municipality?.name ?? null,
          university_name: university?.name ?? null,
        };
      })
    );
    return c.json({ users: usersResult });
  });

  router.get('/users/me/blocks', async (c) => {
    const user = requireUser(c);
    const ownBlocks = (await findByField(firestore, 'user_blocks', 'blocker_id', user.id))
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    const result = await Promise.all(
      ownBlocks.map(async (block) => {
        const target = await userById(firestore, String(block.blocked_id || ''));
        return target
          ? {
              id: target.id,
              username: target.username,
              display_name: target.displayName ?? target.display_name ?? null,
              avatar_url: target.avatarUrl ?? target.avatar_url ?? null,
              created_at: block.created_at ?? null,
            }
          : null;
      })
    );
    return c.json({ blocks: result.filter((item) => item !== null) });
  });

  router.get('/users/:username', async (c) => {
    const username = c.req.param('username').toLowerCase();
    const found = (await allDocs(firestore, 'users')).find(
      (record) =>
        String(record.username || '').toLowerCase() === username &&
        !record.deleted_at &&
        record.status !== 'deleted'
    );
    if (!found) throw new SocialRouteError(404, 'NOT_FOUND', 'Usuario no encontrado');
    const viewer = c.get('user');
    const user = normalizedUser(found);
    const isSelf = viewer?.id === found.id;
    const hiddenFromViewer =
      Boolean(viewer && !isSelf && (await isBlocked(firestore, found.id, viewer.id))) ||
      Boolean(viewer && !isSelf && (await isBlocked(firestore, viewer.id, found.id)));
    const visibility = String(user.profileVisibility ?? user.profile_visibility ?? 'public');
    let canSeeFullProfile = isSelf || visibility === 'public';
    if (visibility === 'community_only' && viewer && !hiddenFromViewer) {
      const targetMemberships = (await findByField(firestore, 'community_members', 'user_id', found.id))
        .filter((member) => member.status === 'active');
      const viewerMemberships = (await findByField(firestore, 'community_members', 'user_id', viewer.id))
        .filter((member) => member.status === 'active');
      canSeeFullProfile = targetMemberships.some((target) =>
        viewerMemberships.some((mine) => mine.community_id === target.community_id)
      );
    }
    if (hiddenFromViewer || (visibility === 'private' && !isSelf) || !canSeeFullProfile) {
      return c.json({
        user: {
          id: found.id,
          username: user.username,
          display_name: user.displayName ?? user.display_name ?? null,
          avatar_url: user.avatarUrl ?? user.avatar_url ?? null,
          profile_visibility: visibility,
          isPrivate: true,
        },
        stats: { publicPosts: 0, followers: 0, following: 0 },
      });
    }
    const posts = (await findByField(firestore, 'posts', 'author_id', found.id)).filter(
      (post) =>
        !post.deleted_at &&
        post.moderation_status === 'active' &&
        post.identity_mode === 'public'
    );
    const resolvedPublicPosts: Doc[] = [];
    for (const post of posts) {
      if (!post.community_id) resolvedPublicPosts.push(post);
      else if (await hasCommunityAccess(firestore, String(post.community_id), null)) resolvedPublicPosts.push(post);
    }
    const [followers, following, viewerFollow, blocked] = await Promise.all([
      findByField(firestore, 'follows', 'target_id', found.id),
      findByField(firestore, 'follows', 'follower_id', found.id),
      viewer && !isSelf
        ? findByField(firestore, 'follows', 'follower_id', viewer.id)
        : Promise.resolve([]),
      viewer && !isSelf ? isBlocked(firestore, viewer.id, found.id) : Promise.resolve(false),
    ]);
    const locationId = (camel: string, snake: string) => user[camel] ?? user[snake] ?? null;
    const [municipality, barrio, university] = await Promise.all(
      [
        locationId('municipalityId', 'municipality_id'),
        locationId('barrioId', 'barrio_id'),
        locationId('universityId', 'university_id'),
      ].map((id) => (id ? getDoc(firestore, 'locations', String(id)) : null))
    );
    return c.json({
      user: {
        id: found.id,
        username: user.username,
        display_name: user.displayName ?? user.display_name ?? null,
        pseudonym: user.pseudonym ?? null,
        avatar_url: user.avatarUrl ?? user.avatar_url ?? null,
        bio: user.bio ?? '',
        municipality_id: locationId('municipalityId', 'municipality_id'),
        barrio_id: locationId('barrioId', 'barrio_id'),
        university_id: locationId('universityId', 'university_id'),
        profile_visibility: visibility,
        created_at: user.createdAt ?? user.created_at ?? null,
        municipality_name: municipality?.name ?? null,
        barrio_name: barrio?.name ?? null,
        university_name: university?.name ?? null,
      },
      stats: {
        publicPosts: resolvedPublicPosts.length,
        followers: followers.filter(
          (item) => !item.deleted_at && item.target_type === 'user'
        ).length,
        following: following.filter((item) => !item.deleted_at && item.target_type === 'user').length,
      },
      isFollowing:
        Boolean(viewer && !isSelf && viewerFollow.some((follow) => follow.target_id === found.id && !follow.deleted_at)),
      isBlocked: blocked,
    });
  });

  router.post('/users/:userId/follow', async (c) => {
    const user = requireUser(c);
    const targetId = c.req.param('userId');
    if (user.id === targetId) badRequest('No puedes seguirte a ti mismo');
    const target = await userById(firestore, targetId);
    if (!target) notFound('Usuario no encontrado');
    if (await isBlocked(firestore, targetId, user.id)) forbidden('Este usuario no permite esta acción');
    if (await isBlocked(firestore, user.id, targetId)) forbidden('No puedes seguir a un usuario bloqueado');
    await follows.doc(pairId(user.id, 'user', targetId)).set(
      {
        follower_id: user.id,
        target_type: 'user',
        target_id: targetId,
        created_at: now(),
      },
      { merge: true }
    );
    return c.json({ following: true });
  });

  router.delete('/users/:userId/follow', async (c) => {
    const user = requireUser(c);
    const targetId = c.req.param('userId');
    const followDocs = await findByField(firestore, 'follows', 'follower_id', user.id);
    const matches = followDocs.filter((item) => item.target_type === 'user' && item.target_id === targetId);
    const batch = firestore.batch();
    for (const follow of matches) batch.delete(follows.doc(follow.id));
    batch.delete(follows.doc(pairId(user.id, 'user', targetId)));
    await batch.commit();
    return c.json({ following: false });
  });

  router.post('/users/:userId/block', async (c) => {
    const user = requireUser(c);
    const targetId = c.req.param('userId');
    if (user.id === targetId) badRequest('No puedes bloquearte a ti mismo');
    if (!(await userById(firestore, targetId))) notFound('Usuario no encontrado');
    const at = now();
    const blockRef = blocks.doc(pairId(user.id, targetId));
    const followDocs = await allDocs(firestore, 'follows');
    const batch = firestore.batch();
    batch.set(
      blockRef,
      { blocker_id: user.id, blocked_id: targetId, created_at: at },
      { merge: true }
    );
    for (const follow of followDocs) {
      if (
        follow.target_type === 'user' &&
        ((follow.follower_id === user.id && follow.target_id === targetId) ||
          (follow.follower_id === targetId && follow.target_id === user.id))
      ) {
        batch.delete(follows.doc(follow.id));
      }
    }
    await batch.commit();
    return c.json({ blocked: true });
  });

  router.delete('/users/:userId/block', async (c) => {
    const user = requireUser(c);
    const targetId = c.req.param('userId');
    const blockDocs = await findByField(firestore, 'user_blocks', 'blocker_id', user.id);
    const batch = firestore.batch();
    for (const block of blockDocs.filter((item) => item.blocked_id === targetId)) {
      batch.delete(blocks.doc(block.id));
    }
    batch.delete(blocks.doc(pairId(user.id, targetId)));
    await batch.commit();
    return c.json({ blocked: false });
  });

  // Full-text-like discovery over bounded collections, with visibility filtering before results.
  router.get('/search', async (c) => {
    const query = (c.req.query('q') || '').trim();
    const type = (c.req.query('type') || 'all').toLowerCase();
    if (!['all', 'posts', 'communities', 'users', 'tags', 'locations'].includes(type)) {
      badRequest('Tipo de búsqueda inválido');
    }
    const viewer = c.get('user');
    const emptyResult = { query, posts: [], communities: [], users: [], tags: [], locations: [] };
    if (query.length < 2) return c.json(emptyResult);
    const needle = query.toLowerCase();
    const result: Record<string, unknown> = { query };
    if (type === 'all' || type === 'posts') {
      const posts = (await allDocs(firestore, 'posts'))
        .filter(
          (post) =>
            !post.deleted_at &&
            post.moderation_status === 'active' &&
            `${post.title || ''} ${post.content || ''}`.toLowerCase().includes(needle)
        )
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      const blockedAuthorIds = new Set(
        viewer
          ? (await findByField(firestore, 'user_blocks', 'blocker_id', viewer.id)).map((item) =>
              String(item.blocked_id)
            )
          : []
      );
      const visible: Array<Record<string, unknown>> = [];
      for (const post of posts) {
        if (post.author_id && blockedAuthorIds.has(String(post.author_id))) continue;
        if (!(await hasCommunityAccess(firestore, post.community_id ? String(post.community_id) : null, viewer))) continue;
        const [community, locations] = await Promise.all([
          post.community_id
          ? await getDoc(firestore, 'communities', String(post.community_id))
          : null,
          postLocationNames(firestore, post),
        ]);
        visible.push(publicPostShape(post, viewer, community, locations));
        if (visible.length === 15) break;
      }
      result.posts = visible;
    }
    if (type === 'all' || type === 'communities') {
      const allCommunities = (await allDocs(firestore, 'communities'))
        .filter((community) => !community.deleted_at)
        .filter((community) => `${community.name || ''} ${community.description || ''}`.toLowerCase().includes(needle))
        .sort((a, b) => Number(b.member_count || 0) - Number(a.member_count || 0));
      const visible = [];
      for (const community of allCommunities) {
        const member = viewer ? await membership(firestore, community.id, viewer.id) : null;
        if (community.visibility === 'private' && member?.status !== 'active' && !viewer?.adminRoles.length) continue;
        visible.push({
          id: community.id,
          slug: community.slug,
          name: community.name,
          description: community.description,
          avatar_url: community.avatar_url ?? null,
          category: community.category,
          visibility: community.visibility,
          membership_mode: community.membership_mode,
          member_count: Number(community.member_count || 0),
        });
        if (visible.length === 12) break;
      }
      result.communities = visible;
    }
    if (type === 'all' || type === 'users') {
      const blockedIds = new Set(
        viewer
          ? (await findByField(firestore, 'user_blocks', 'blocker_id', viewer.id)).map((item) =>
              String(item.blocked_id)
            )
          : []
      );
      result.users = (await allDocs(firestore, 'users'))
        .filter((user) => !user.deleted_at && user.status === 'active')
        .filter((user) => user.profileVisibility !== 'private' && user.profile_visibility !== 'private')
        .filter((user) => !blockedIds.has(user.id))
        .filter((user) => `${user.username || ''} ${user.displayName || user.display_name || ''}`.toLowerCase().includes(needle))
        .sort((a, b) => String(a.username || '').localeCompare(String(b.username || '')))
        .slice(0, 12)
        .map((user) => ({
          id: user.id,
          username: user.username,
          display_name: user.displayName ?? user.display_name ?? null,
          avatar_url: user.avatarUrl ?? user.avatar_url ?? null,
          bio: user.bio ?? '',
        }));
    }
    if (type === 'all' || type === 'tags') {
      const counts = new Map<string, { name: string; slug: string; usage_count: number }>();
      for (const post of await allDocs(firestore, 'posts')) {
        if (post.deleted_at || post.moderation_status !== 'active') continue;
        if (!(await hasCommunityAccess(firestore, post.community_id ? String(post.community_id) : null, viewer))) continue;
        for (const rawTag of parseArray<unknown>(post.tags)) {
          const name = typeof rawTag === 'string' ? rawTag.replace(/^#/, '') : String((rawTag as Doc)?.name || '');
          const slug = typeof rawTag === 'string' ? slugify(name) : String((rawTag as Doc)?.slug || slugify(name));
          if (!name.toLowerCase().includes(needle) && !slug.includes(needle)) continue;
          const item = counts.get(slug) ?? { name, slug, usage_count: 0 };
          item.usage_count += 1;
          counts.set(slug, item);
        }
      }
      result.tags = [...counts.values()]
        .sort((a, b) => b.usage_count - a.usage_count)
        .slice(0, 12);
    }
    if (type === 'all' || type === 'locations') {
      const stored = await allDocs(firestore, 'locations');
      const merged = new Map<string, Doc>(
        (seededLocations as Array<Record<string, unknown> & { id: string }>).map((location) => [
          location.id,
          location,
        ])
      );
      for (const location of stored) merged.set(location.id, location);
      result.locations = [...merged.values()]
        .filter((location) => location.is_active !== false)
        .filter((location) => String(location.name || '').toLowerCase().includes(needle))
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
        .slice(0, 15)
        .map((location) => ({
          id: location.id,
          parent_id: location.parent_id ?? null,
          type: location.type,
          name: location.name,
          slug: location.slug,
        }));
    }
    return c.json(result);
  });

  // Trending tags and posts, scored from recent public posts and distinct authors.
  router.get('/trends', async (c) => {
    const scope = (c.req.query('scope') || 'general').toLowerCase();
    const locationId = c.req.query('locationId') || null;
    if (!['general', 'municipality', 'sector', 'university'].includes(scope)) {
      badRequest('Alcance de tendencias inválido');
    }
    const rawLimit = Number(c.req.query('limit') || 10);
    if (!Number.isFinite(rawLimit)) badRequest('Límite inválido');
    const limit = Math.min(20, Math.max(1, rawLimit));
    const since = Date.now() - 72 * 60 * 60 * 1000;
    const field = scope === 'municipality' ? 'municipality_id' : scope === 'sector' ? 'barrio_id' : 'university_id';
    const eligible: Doc[] = [];
    for (const post of await allDocs(firestore, 'posts')) {
      const created = new Date(String(post.created_at || '')).getTime();
      if (post.deleted_at || post.moderation_status !== 'active' || !Number.isFinite(created) || created < since) continue;
      if (locationId && scope !== 'general' && post[field] !== locationId) continue;
      if (post.community_id && !(await isPublicCommunity(firestore, String(post.community_id)))) continue;
      eligible.push(post);
    }
    const tagScores = new Map<
      string,
      { name: string; slug: string; postIds: Set<string>; authors: Set<string>; recent: number; engagement: number }
    >();
    for (const post of eligible) {
      const created = new Date(String(post.created_at || '')).getTime();
      for (const rawTag of parseArray<unknown>(post.tags)) {
        const name = typeof rawTag === 'string' ? rawTag.replace(/^#/, '') : String((rawTag as Doc)?.name || '');
        const slug = typeof rawTag === 'string' ? slugify(name) : String((rawTag as Doc)?.slug || slugify(name));
        if (!slug) continue;
        const current = tagScores.get(slug) ?? {
          name,
          slug,
          postIds: new Set<string>(),
          authors: new Set<string>(),
          recent: 0,
          engagement: 0,
        };
        current.postIds.add(post.id);
        if (post.author_id) current.authors.add(String(post.author_id));
        if (created >= Date.now() - 12 * 60 * 60 * 1000) current.recent += 1;
        current.engagement +=
          Number(post.unique_interactor_count || 0) + Number(post.comment_count || 0);
        tagScores.set(slug, current);
      }
    }
    const topics = [...tagScores.values()]
      .map((tag) => ({
        tagId: tag.slug,
        name: tag.name,
        slug: tag.slug,
        postCount: tag.postIds.size,
        uniqueAuthors: tag.authors.size,
        recentPosts12h: tag.recent,
        velocityRatio: tag.postIds.size ? Number((tag.recent / tag.postIds.size).toFixed(2)) : 0,
        trendScore: Number((tag.authors.size * 2.5 + tag.recent * 2 + Math.log1p(tag.engagement)).toFixed(2)),
      }))
      .sort((a, b) => b.trendScore - a.trendScore)
      .slice(0, limit);
    const hotPosts = await Promise.all(eligible
      .sort(
        (a, b) =>
          Number(b.unique_interactor_count || 0) * 2 +
            Number(b.comment_count || 0) * 2 +
            Number(b.reaction_count || 0) -
          (Number(a.unique_interactor_count || 0) * 2 +
            Number(a.comment_count || 0) * 2 +
            Number(a.reaction_count || 0)) ||
          String(b.created_at || '').localeCompare(String(a.created_at || ''))
      )
      .slice(0, limit)
      .map(async (post) => ({
          id: post.id,
          post_type: post.post_type,
          title: post.title ?? null,
          excerpt: String(post.content || '').slice(0, 140),
          reaction_count: Number(post.reaction_count || 0),
          comment_count: Number(post.comment_count || 0),
          unique_interactor_count: Number(post.unique_interactor_count || 0),
          created_at: post.created_at,
          ...await postLocationNames(firestore, post),
        })));
    c.header('Cache-Control', 'public, max-age=60');
    return c.json({ scope, locationId, windowHours: 72, topics, hotPosts });
  });

  // Aggregated-only map activity, suppressing low-volume zones with k-anonymity.
  router.get('/map/activity', async (c) => {
    const municipalityId = c.req.query('municipalityId') || null;
    const rawHours = Number(c.req.query('hours') || 168);
    if (!Number.isFinite(rawHours)) badRequest('Ventana de tiempo inválida');
    const hours = Math.min(720, Math.max(6, rawHours));
    const config =
    (await getDoc(firestore, 'platform_config', 'map_k_anonymity_min_authors')) ??
    (await findByField(firestore, 'platform_config', 'key', 'map_k_anonymity_min_authors'))[0] ??
    null;
    const minimumAuthors = Math.max(3, Number(config?.value_json || 3));
    const start = Date.now() - hours * 60 * 60 * 1000;
    const stored = await allDocs(firestore, 'locations');
    const locationMap = new Map<string, Doc>(
      (seededLocations as Array<Record<string, unknown> & { id: string }>).map((location) => [
        location.id,
        location,
      ])
    );
    for (const location of stored) locationMap.set(location.id, location);
    const eligiblePosts: Doc[] = [];
    for (const post of await allDocs(firestore, 'posts')) {
      const created = new Date(String(post.created_at || '')).getTime();
      if (
        post.deleted_at ||
        post.moderation_status !== 'active' ||
        !Number.isFinite(created) ||
        created < start
      ) {
        continue;
      }
      if (post.community_id && !(await isPublicCommunity(firestore, String(post.community_id)))) continue;
      eligiblePosts.push(post);
    }
    const zones = [...locationMap.values()]
      .filter(
        (location) =>
          location.is_active !== false &&
          ['barrio', 'sector', 'university'].includes(String(location.type)) &&
          typeof location.approx_lat === 'number' &&
          (!municipalityId || location.parent_id === municipalityId)
      )
      .map((location) => {
        const posts = eligiblePosts.filter(
          (post) => post.barrio_id === location.id || post.university_id === location.id
        );
        const authors = new Set(posts.map((post) => String(post.author_id || '')).filter(Boolean));
        const visible = authors.size >= minimumAuthors;
        return {
          locationId: location.id,
          type: location.type,
          name: location.name,
          slug: location.slug,
          approxLat: location.approx_lat,
          approxLng: location.approx_lng,
          hasVisibleActivity: visible,
          postCount: visible ? posts.length : 0,
          interactionVolume: visible
            ? posts.reduce(
                (sum, post) => sum + Number(post.reaction_count || 0) + Number(post.comment_count || 0),
                0
              )
            : 0,
          privacySuppressed: posts.length > 0 && !visible,
          _sortPostCount: posts.length,
          _sortName: String(location.name || ''),
        };
      })
      .sort((a, b) => b._sortPostCount - a._sortPostCount || a._sortName.localeCompare(b._sortName))
      .map(({ _sortPostCount: _count, _sortName: _name, ...zone }) => zone);
    const communityMarkers = (await allDocs(firestore, 'communities'))
      .filter((community) => !community.deleted_at && community.visibility === 'public')
      .filter((community) => !municipalityId || community.municipality_id === municipalityId)
      .sort((a, b) => Number(b.member_count || 0) - Number(a.member_count || 0))
      .slice(0, 30)
      .map((community) => {
        const barrio = community.barrio_id ? locationMap.get(String(community.barrio_id)) : undefined;
        const university = community.university_id
          ? locationMap.get(String(community.university_id))
          : undefined;
        const municipality = community.municipality_id
          ? locationMap.get(String(community.municipality_id))
          : undefined;
        const location = barrio || university || municipality;
        return {
          id: community.id,
          slug: community.slug,
          name: community.name,
          category: community.category,
          member_count: Number(community.member_count || 0),
          post_count: Number(community.post_count || 0),
          approx_lat: location?.approx_lat ?? null,
          approx_lng: location?.approx_lng ?? null,
          location_name: location?.name ?? null,
        };
      });
    c.header('Cache-Control', 'public, max-age=120');
    return c.json({
      privacyPolicy: {
        kAnonymityMinAuthors: minimumAuthors,
        storesExactUserGps: false,
        attribution: '© OpenStreetMap contributors • OpenFreeMap / MapLibre',
      },
      zones,
      communities: communityMarkers,
    });
  });

  return router;
}

async function isPublicCommunity(firestore: Firestore, communityId: string) {
  const community = await getDoc(firestore, 'communities', communityId);
  return Boolean(community && !community.deleted_at && community.visibility === 'public');
}
