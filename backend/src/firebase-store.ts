import { FieldValue, type Firestore, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { createHash, randomUUID } from 'node:crypto';
import seededLocations from './data/locations-seed.json';
import { FirebaseContentError } from './firebase-app';
import type { FirebaseNotificationInput } from './firebase-notifications';
import type {
  FirebaseCommentInput,
  FirebaseContentStore,
  FirebaseLocationRecord,
  FirebaseNotificationStore,
  FirebasePrincipal,
  FirebasePostInput,
  FirebaseUserRecord,
  FirebaseUserStore,
  FirebaseLocationStore,
} from './firebase-app';

interface FirebaseStorageFile {
  save(
    bytes: Buffer,
    options: { metadata: { contentType: string; cacheControl: string } }
  ): Promise<unknown>;
  download(): Promise<[Buffer]>;
  getMetadata(): Promise<unknown[]>;
}

interface FirebaseStorageBucket {
  file(path: string): FirebaseStorageFile;
}

function usernameBase(principal: FirebasePrincipal) {
  const emailName = principal.email?.split('@')[0] || 'vecino';
  const cleanName = emailName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'vecino';
  return `${cleanName}_${principal.uid.slice(-6).toLowerCase()}`.slice(0, 30);
}

export function createFirestoreUserStore(firestore: Firestore): FirebaseUserStore {
  const users = firestore.collection('users');
  const usernames = firestore.collection('usernames');
  const preferences = firestore.collection('user_preferences');
  const deleteDocuments = async (documents: QueryDocumentSnapshot[]) => {
    for (let offset = 0; offset < documents.length; offset += 500) {
      const batch = firestore.batch();
      for (const document of documents.slice(offset, offset + 500)) batch.delete(document.ref);
      await batch.commit();
    }
  };

  return {
    async getUser(uid) {
      const snapshot = await users.doc(uid).get();
      return snapshot.exists ? (snapshot.data() as FirebaseUserRecord) : null;
    },

    async updateUser(uid, updates) {
      const userRef = users.doc(uid);
      return firestore.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(userRef);
        if (!snapshot.exists) throw new Error('USER_NOT_FOUND');
        const current = snapshot.data() as FirebaseUserRecord;
        const nextUsername = updates.username?.toLowerCase();
        const currentUsername = current.username.toLowerCase();
        if (nextUsername && nextUsername !== currentUsername) {
          const nextUsernameRef = usernames.doc(nextUsername);
          const nextUsernameSnapshot = await transaction.get(nextUsernameRef);
          if (nextUsernameSnapshot.exists && nextUsernameSnapshot.get('uid') !== uid) {
            throw new Error('USERNAME_TAKEN');
          }
          transaction.set(nextUsernameRef, { uid });
          transaction.delete(usernames.doc(currentUsername));
        }

        const cleanUpdates = Object.fromEntries(
          Object.entries(updates).filter(([, value]) => value !== undefined)
        );
        const user = {
          ...current,
          ...cleanUpdates,
          ...(updates.username ? { username: updates.username } : {}),
          updatedAt: new Date().toISOString(),
        };
        transaction.update(userRef, { ...cleanUpdates, updatedAt: user.updatedAt });
        return user;
      });
    },

    async anonymizeAccount(uid) {
      const userRef = users.doc(uid);
      const snapshot = await userRef.get();
      if (!snapshot.exists) return;
      const user = snapshot.data() as FirebaseUserRecord;
      const deletedUsername = `deleted_${uid.slice(-10)}`;
      const now = new Date().toISOString();
      const batch = firestore.batch();
      batch.update(userRef, {
        username: deletedUsername,
        displayName: 'Usuario eliminado',
        pseudonym: null,
        email: null,
        avatarUrl: null,
        bio: '',
        municipalityId: null,
        barrioId: null,
        universityId: null,
        status: 'deleted',
        deletedAt: now,
        updatedAt: now,
      });
      if (user.username) batch.delete(usernames.doc(user.username.toLowerCase()));
      batch.delete(preferences.doc(uid));
      await batch.commit();

      const [ownedPosts, ownedComments, tokens, userAccounts, sessions, roles, userNotifications, notificationDedupe] =
        await Promise.all([
          firestore.collection('posts').where('author_id', '==', uid).get(),
          firestore.collection('comments').where('author_id', '==', uid).get(),
          firestore.collection('device_tokens').where('user_id', '==', uid).get(),
          firestore.collection('accounts').where('user_id', '==', uid).get(),
          firestore.collection('sessions').where('user_id', '==', uid).get(),
          firestore.collection('admin_roles').where('user_id', '==', uid).get(),
          firestore.collection('notifications').where('user_id', '==', uid).get(),
          firestore.collection('notification_dedupe').where('user_id', '==', uid).get(),
        ]);
      for (const records of [
        tokens.docs,
        userAccounts.docs,
        sessions.docs,
        roles.docs,
        userNotifications.docs,
        notificationDedupe.docs,
      ]) {
        await deleteDocuments(records);
      }
      await firestore.collection('notification_rate_limits').doc(uid).delete();

      for (const docs of [ownedPosts.docs, ownedComments.docs]) {
        for (let offset = 0; offset < docs.length; offset += 500) {
          const scrub = firestore.batch();
          for (const doc of docs.slice(offset, offset + 500)) {
            scrub.update(doc.ref, {
              author_profile: {
                username: null,
                displayName: 'Usuario eliminado',
                pseudonym: null,
                avatarUrl: null,
              },
              identity_mode: 'anonymous',
              anonymous_alias: 'Usuario eliminado',
            });
          }
          await scrub.commit();
        }
      }

      const [authoredReactions, following, followedBy, blockedBy, blocking] = await Promise.all([
        firestore.collection('reactions').where('user_id', '==', uid).get(),
        firestore.collection('follows').where('follower_id', '==', uid).get(),
        firestore.collection('follows').where('target_id', '==', uid).get(),
        firestore.collection('user_blocks').where('blocker_id', '==', uid).get(),
        firestore.collection('user_blocks').where('blocked_id', '==', uid).get(),
      ]);
      for (const docs of [following.docs, followedBy.docs, blockedBy.docs, blocking.docs]) {
        await deleteDocuments(docs);
      }

      for (let offset = 0; offset < authoredReactions.docs.length; offset += 250) {
        const updates = firestore.batch();
        for (const reaction of authoredReactions.docs.slice(offset, offset + 250)) {
          const targetType = reaction.get('target_type');
          const targetId = String(reaction.get('target_id'));
          const target = (targetType === 'comment' ? firestore.collection('comments') : firestore.collection('posts')).doc(targetId);
          const targetSnapshot = await target.get();
          updates.delete(reaction.ref);
          if (targetSnapshot.exists) {
            const scoreDelta = reaction.get('reaction_type') === 'downvote' ? 1 : -1;
            updates.update(target, {
              reaction_count: FieldValue.increment(-1),
              ...(targetType === 'post' ? {
                upvote_count: FieldValue.increment(scoreDelta),
                unique_interactor_count: FieldValue.increment(-1),
              } : {}),
            });
          }
        }
        await updates.commit();
      }

      const votes = await firestore.collectionGroup('votes').where('user_id', '==', uid).get();
      for (const vote of votes.docs) {
        const pollRef = vote.ref.parent.parent;
        if (!pollRef) continue;
        const poll = await pollRef.get();
        if (!poll.exists) {
          await vote.ref.delete();
          continue;
        }
        const options = [...(poll.get('options') as Array<Record<string, unknown>>)];
        const option = options.find((item) => item.id === vote.get('option_id'));
        if (option) option.vote_count = Math.max(0, Number(option.vote_count || 0) - 1);
        const voteBatch = firestore.batch();
        voteBatch.delete(vote.ref);
        voteBatch.update(pollRef, {
          options,
          total_votes: Math.max(0, Number(poll.get('total_votes') || 0) - 1),
        });
        await voteBatch.commit();
      }
    },

    async getPreferences(uid) {
      const snapshot = await preferences.doc(uid).get();
      return snapshot.exists ? (snapshot.data() as Record<string, unknown>) : null;
    },

    async updatePreferences(uid, updates) {
      const prefRef = preferences.doc(uid);
      const existing = await prefRef.get();
      const values = {
        ...updates,
        updated_at: new Date().toISOString(),
      };
      await prefRef.set(values, { merge: true });
      return { ...(existing.data() || { user_id: uid }), ...values };
    },

    async provisionUser(principal) {
      const userRef = users.doc(principal.uid);
      return firestore.runTransaction(async (transaction) => {
        const existing = await transaction.get(userRef);
        if (existing.exists) {
          const user = {
            ...existing.data(),
            updatedAt: new Date().toISOString(),
          } as FirebaseUserRecord;
          transaction.update(userRef, { updatedAt: user.updatedAt });
          return { user, isNewUser: false };
        }

        const username = usernameBase(principal);
        const usernameRef = usernames.doc(username);
        const usernameSnapshot = await transaction.get(usernameRef);
        if (usernameSnapshot.exists) {
          throw new Error('Unable to reserve username; retry sign-in.');
        }

        const now = new Date().toISOString();
        const user: FirebaseUserRecord = {
          id: principal.uid,
          uid: principal.uid,
          username,
          displayName: principal.name || principal.email?.split('@')[0] || 'Usuario RUMORA',
          pseudonym: null,
          email: principal.email || null,
          avatarUrl: principal.picture || null,
          bio: '',
          municipalityId: null,
          barrioId: null,
          universityId: null,
          profileVisibility: 'public',
          status: 'active',
          onboardingCompleted: false,
          adminRoles: [],
          createdAt: now,
          updatedAt: now,
        };
        transaction.create(usernameRef, { uid: principal.uid });
        transaction.create(userRef, user);
        transaction.create(preferences.doc(principal.uid), {
          user_id: principal.uid,
          notify_comments: 1,
          notify_replies: 1,
          notify_reactions: 1,
          notify_join_requests: 1,
          notify_join_accepted: 1,
          notify_community_activity: 1,
          notify_trends: 1,
          notify_events: 1,
          quiet_hours_start: null,
          quiet_hours_end: null,
          interest_tags_json: '[]',
          default_identity_mode: 'public',
          allow_location_recommendations: 1,
          show_university_badge: 1,
          updated_at: now,
        });
        return { user, isNewUser: true };
      });
    },
  };
}

export function createFirestoreLocationStore(firestore: Firestore): FirebaseLocationStore {
  const locations = firestore.collection('locations');
  return {
    async listLocations() {
      const snapshot = await locations.get();
      const stored = snapshot.docs.map((document) => ({
        id: document.id,
        ...document.data(),
      })) as FirebaseLocationRecord[];
      const merged = new Map(
        (seededLocations as FirebaseLocationRecord[]).map((location) => [location.id, location])
      );
      for (const location of stored) merged.set(location.id, location);
      return [...merged.values()];
    },
  };
}

export function createFirestoreNotificationStore(firestore: Firestore): FirebaseNotificationStore {
  const notifications = firestore.collection('notifications');
  const deviceTokens = firestore.collection('device_tokens');
  const tokenDocumentId = (token: string) =>
    Buffer.from(token).toString('base64url');

  return {
    async listNotifications(uid, limit, unreadOnly) {
      const snapshot = await notifications.where('user_id', '==', uid).get();
      const all = snapshot.docs
        .map<Record<string, unknown> & { id: string }>((document) => ({
          id: document.id,
          ...(document.data() as Record<string, unknown>),
        }))
        .sort((left, right) =>
          String(right.created_at || '').localeCompare(String(left.created_at || ''))
        );
      const unreadCount = all.filter((item) => item.is_read !== true && item.is_read !== 1).length;
      const visible = (unreadOnly
        ? all.filter((item) => item.is_read !== true && item.is_read !== 1)
        : all
      ).slice(0, limit);
      return {
        unreadCount,
        notifications: visible.map((item) => ({
          id: item.id,
          type: item.type,
          title: item.title,
          body: item.body,
          data:
            typeof item.data_json === 'string'
              ? JSON.parse(item.data_json || '{}')
              : item.data || {},
          isRead: item.is_read === true || item.is_read === 1,
          createdAt: item.created_at,
        })),
      };
    },

    async markNotificationRead(uid, id) {
      const reference = notifications.doc(id);
      await firestore.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (snapshot.exists && snapshot.get('user_id') === uid) {
          transaction.update(reference, { is_read: 1, updated_at: new Date().toISOString() });
        }
      });
    },

    async markAllNotificationsRead(uid) {
      const snapshot = await notifications.where('user_id', '==', uid).get();
      const unread = snapshot.docs.filter(
        (document) => document.get('is_read') !== true && document.get('is_read') !== 1
      );
      for (let offset = 0; offset < unread.length; offset += 500) {
        const batch = firestore.batch();
        for (const document of unread.slice(offset, offset + 500)) {
          batch.update(document.ref, { is_read: 1, updated_at: new Date().toISOString() });
        }
        await batch.commit();
      }
    },

    async registerDeviceToken(uid, token, platform) {
      await deviceTokens.doc(tokenDocumentId(token)).set({
        user_id: uid,
        token,
        platform,
        is_active: 1,
        updated_at: new Date().toISOString(),
      });
    },

    async removeDeviceToken(uid, token) {
      const reference = deviceTokens.doc(tokenDocumentId(token));
      const snapshot = await reference.get();
      if (snapshot.exists && snapshot.get('user_id') === uid) {
        await reference.delete();
      }
    },

    async removeAllDeviceTokens(uid) {
      const snapshot = await deviceTokens.where('user_id', '==', uid).get();
      for (let offset = 0; offset < snapshot.docs.length; offset += 500) {
        const batch = firestore.batch();
        for (const document of snapshot.docs.slice(offset, offset + 500)) batch.delete(document.ref);
        await batch.commit();
      }
    },
  };
}

export function createFirestoreContentStore(
  firestore: Firestore,
  bucket: FirebaseStorageBucket,
  analyticsSalt: () => string = () => ''
): FirebaseContentStore {
  const posts = firestore.collection('posts');
  const comments = firestore.collection('comments');
  const polls = firestore.collection('polls');
  const reactions = firestore.collection('reactions');
  const users = firestore.collection('users');
  const locations = firestore.collection('locations');
  const now = () => new Date().toISOString();
  const reactionScore = (kind: string) => (kind === 'downvote' ? -1 : 1);
  const reactionId = (targetType: string, targetId: string, uid: string) =>
    createHash('sha256').update(`${targetType}:${targetId}:${uid}`).digest('hex');
  const tagSlug = (value: string) =>
    value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  const loadUser = async (uid: string) => {
    const snapshot = await users.doc(uid).get();
    return snapshot.exists ? (snapshot.data() as FirebaseUserRecord) : null;
  };
  const loadLocation = async (id: string | null | undefined) => {
    if (!id) return null;
    const saved = await locations.doc(id).get();
    const seed = (seededLocations as FirebaseLocationRecord[]).find((item) => item.id === id);
    return saved.exists ? ({ id, ...saved.data() } as FirebaseLocationRecord) : seed || null;
  };
  const communityAccess = async (communityId: string | null, uid: string | null) => {
    if (!communityId) return true;
    const community = await firestore.collection('communities').doc(communityId).get();
    if (!community.exists || community.get('deleted_at')) return false;
    if (community.get('visibility') !== 'private') return true;
    if (!uid) return false;
    const member = await firestore.collection('community_members')
      .where('community_id', '==', communityId).where('user_id', '==', uid).limit(1).get();
    return member.docs.some((doc) => doc.get('status') === 'active');
  };
  const formatPost = async (snapshot: FirebasePostRecord, viewer: FirebaseUserRecord | null) => {
    const author = snapshot.author_profile as Record<string, unknown>;
    const authorData = snapshot.identity_mode === 'anonymous'
      ? {
          identityMode: 'anonymous',
          displayName: snapshot.anonymous_alias || 'Anónimo',
          username: null,
          avatarUrl: null,
          authorId: null,
          isAnonymous: true,
        }
      : snapshot.identity_mode === 'pseudonym'
        ? {
            identityMode: 'pseudonym',
            displayName: String(author.pseudonym || `Vecino_${String(author.username || '').slice(0, 4) || 'BGA'}`),
            username: null,
            avatarUrl: null,
            authorId: null,
            isAnonymous: false,
          }
        : {
            identityMode: 'public',
            displayName: String(author.displayName || author.username || 'Usuario'),
            username: author.username || null,
            avatarUrl: author.avatarUrl || null,
            authorId: snapshot.author_id,
            isAnonymous: false,
          };
    const [municipality, barrio, university, community] = await Promise.all([
      loadLocation(snapshot.municipality_id),
      loadLocation(snapshot.barrio_id),
      loadLocation(snapshot.university_id),
      snapshot.community_id
        ? firestore.collection('communities').doc(snapshot.community_id).get()
        : Promise.resolve(null),
    ]);
    let poll: Record<string, unknown> | null = null;
    if (snapshot.poll_id) poll = await readPoll(String(snapshot.poll_id), viewer?.uid ?? null);
    const media = Array.isArray(snapshot.media) ? snapshot.media as Array<Record<string, unknown>> : [];
    return {
      id: snapshot.id,
      postType: snapshot.post_type,
      title: snapshot.title ?? null,
      content: snapshot.content,
      author: authorData,
      isMine: viewer?.uid === snapshot.author_id,
      community: snapshot.community_id
        ? {
            id: snapshot.community_id,
            name: community?.get('name') ?? snapshot.community_name ?? null,
            slug: community?.get('slug') ?? snapshot.community_slug ?? null,
          }
        : null,
      location: {
        municipalityId: snapshot.municipality_id ?? null,
        municipalityName: municipality?.name ?? null,
        barrioId: snapshot.barrio_id ?? null,
        barrioName: barrio?.name ?? null,
        universityId: snapshot.university_id ?? null,
        universityName: university?.name ?? null,
      },
      reactionCount: Number(snapshot.reaction_count || 0),
      upvoteCount: Number(snapshot.upvote_count || 0),
      commentCount: Number(snapshot.comment_count || 0),
      myReaction: viewer ? await readReaction('post', snapshot.id, viewer.uid) : null,
      tags: Array.isArray(snapshot.tags) ? snapshot.tags : [],
      media: media.map((item) => ({
        id: item.id,
        url: `/api/v1/posts/media/${encodeURIComponent(String(item.storage_key))}`,
        mimeType: item.mime_type,
        sizeBytes: item.size_bytes,
        width: null,
        height: null,
      })),
      poll,
      eventAt: snapshot.event_at ?? null,
      editedAt: snapshot.edited_at ?? null,
      createdAt: snapshot.created_at,
    };
  };
  const readReaction = async (targetType: string, targetId: string, uid: string) => {
    const snapshot = await reactions.doc(reactionId(targetType, targetId, uid)).get();
    return snapshot.exists ? snapshot.get('reaction_type') as string : null;
  };
  const readPoll = async (pollId: string, viewerUid: string | null) => {
    const snapshot = await polls.doc(pollId).get();
    if (!snapshot.exists) return null;
    const data = snapshot.data()!;
    const options = Array.isArray(data.options) ? data.options as Array<Record<string, unknown>> : [];
    const vote = viewerUid ? await snapshot.ref.collection('votes').doc(viewerUid).get() : null;
    const total = Number(data.total_votes || 0);
    const closesAt = data.closes_at as string | null;
    return {
      id: snapshot.id,
      postId: data.post_id,
      question: data.question,
      allowVoteChange: data.allow_vote_change === true || data.allow_vote_change === 1,
      isClosed: data.is_closed === true || data.is_closed === 1 ||
        (closesAt ? new Date(closesAt).getTime() <= Date.now() : false),
      closesAt,
      totalVotes: total,
      myVoteOptionId: vote?.exists ? vote.get('option_id') : null,
      options: options.map((option) => ({
        id: option.id,
        label: option.label,
        voteCount: Number(option.vote_count || 0),
        percentage: total > 0 ? Math.round((Number(option.vote_count || 0) / total) * 100) : 0,
      })),
    };
  };
  const getVisiblePost = async (id: string, viewer: FirebaseUserRecord | null) => {
    const snapshot = await posts.doc(id).get();
    if (!snapshot.exists) return null;
    const post = { id: snapshot.id, ...snapshot.data() } as FirebasePostRecord;
    if (post.deleted_at) return null;
    if (post.moderation_status !== 'active' && viewer?.uid !== post.author_id && !viewer?.adminRoles.length) {
      return null;
    }
    if (!(await communityAccess(post.community_id ?? null, viewer?.uid ?? null))) return null;
    return post;
  };
  const formatComment = async (doc: FirebasePostRecord, viewer: FirebaseUserRecord | null) => {
    const author = doc.author_profile as Record<string, unknown>;
    const identity = doc.identity_mode;
    const safeAuthor = identity === 'anonymous'
      ? { identityMode: identity, displayName: doc.anonymous_alias || 'Anónimo', username: null, avatarUrl: null, authorId: null, isAnonymous: true }
      : identity === 'pseudonym'
        ? { identityMode: identity, displayName: String(author.pseudonym || 'Un vecino'), username: null, avatarUrl: null, authorId: null, isAnonymous: false }
        : { identityMode: identity, displayName: String(author.displayName || 'Usuario'), username: author.username || null, avatarUrl: author.avatarUrl || null, authorId: doc.author_id, isAnonymous: false };
    return {
      id: doc.id,
      postId: doc.post_id,
      parentCommentId: doc.parent_comment_id ?? null,
      content: doc.content,
      author: safeAuthor,
      isMine: viewer?.uid === doc.author_id,
      reactionCount: Number(doc.reaction_count || 0),
      editedAt: doc.edited_at ?? null,
      createdAt: doc.created_at,
    };
  };

  return {
    async createPost(user, input, moderationStatus) {
      const postId = `pst_${randomUUID().replace(/-/g, '')}`;
      const timestamp = now();
      const tags = input.tags.map((raw) => {
        const name = raw.replace(/^#/, '').trim();
        return { name, slug: tagSlug(name) };
      }).filter((tag) => tag.slug);
      let pollId: string | null = null;
      const post: FirebasePostRecord = {
        id: postId,
        author_id: user.uid,
        author_profile: {
          username: user.username,
          displayName: user.displayName,
          pseudonym: user.pseudonym,
          avatarUrl: user.avatarUrl,
        },
        identity_mode: input.identityMode,
        anonymous_alias: input.identityMode === 'anonymous'
          ? `Anónimo #${Math.floor(1000 + Math.random() * 9000)}`
          : null,
        post_type: input.postType,
        title: input.title?.trim() || null,
        content: input.content.trim(),
        community_id: input.communityId ?? null,
        municipality_id: input.municipalityId ?? user.municipalityId ?? 'loc_bucaramanga',
        barrio_id: input.barrioId ?? user.barrioId,
        university_id: input.universityId ?? user.universityId,
        reaction_count: 0,
        upvote_count: 0,
        comment_count: 0,
        unique_interactor_count: 0,
        moderation_status: moderationStatus,
        event_at: input.eventAt ?? null,
        edited_at: null,
        deleted_at: null,
        created_at: timestamp,
        tags,
        media: [],
        poll_id: null,
      };
      if (input.communityId && !(await communityAccess(input.communityId, user.uid))) {
        throw new FirebaseContentError(403, 'FORBIDDEN', 'No tienes acceso a esta comunidad');
      }
      if (input.poll) {
        pollId = `pol_${randomUUID().replace(/-/g, '')}`;
        post.poll_id = pollId;
      }
      const batch = firestore.batch();
      batch.create(posts.doc(postId), post);
      if (input.poll) {
        batch.create(polls.doc(pollId!), {
          id: pollId,
          post_id: postId,
          author_id: user.uid,
          question: input.poll.question.trim(),
          allow_vote_change: input.poll.allowVoteChange,
          is_closed: false,
          closes_at: input.poll.closesAt ?? null,
          total_votes: 0,
          options: input.poll.options.map((label, position) => ({
            id: `opt_${randomUUID().replace(/-/g, '')}`,
            label: label.trim(),
            position,
            vote_count: 0,
          })),
          created_at: timestamp,
        });
      }
      await batch.commit();
      return (await this.getPost(postId, user))!;
    },

    async listPosts(filters) {
      const snapshot = await posts.orderBy('created_at', 'desc').limit(500).get();
      let items = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }) as FirebasePostRecord)
        .filter((post) => !post.deleted_at && post.moderation_status === 'active');
      if (filters.communityId) {
        items = items.filter((post) => post.community_id === filters.communityId);
      }
      if (filters.postType) items = items.filter((post) => post.post_type === filters.postType);
      if (filters.username) {
        const target = filters.username.toLowerCase();
        items = items.filter((post) => post.identity_mode === 'public' &&
          String((post.author_profile as Record<string, unknown>).username || '').toLowerCase() === target);
      }
      if (filters.viewer) {
        const blocks = await firestore.collection('user_blocks')
          .where('blocker_id', '==', filters.viewer.uid).get();
        const blocked = new Set(blocks.docs.map((doc) => String(doc.get('blocked_id'))));
        items = items.filter((post) => !blocked.has(post.author_id));
      }
      const accessible: FirebasePostRecord[] = [];
      for (const post of items) {
        if (await communityAccess(post.community_id ?? null, filters.viewer?.uid ?? null)) {
          accessible.push(post);
        }
      }
      const page = accessible.slice(filters.offset, filters.offset + filters.limit);
      return {
        posts: await Promise.all(page.map((post) => formatPost(post, filters.viewer))),
        hasMore: accessible.length > filters.offset + filters.limit,
      };
    },

    async getPost(id, viewer) {
      const post = await getVisiblePost(id, viewer);
      return post ? formatPost(post, viewer) : null;
    },

    async updatePost(id, uid, updates) {
      const reference = posts.doc(id);
      const snapshot = await reference.get();
      if (!snapshot.exists || snapshot.get('deleted_at')) {
        throw new FirebaseContentError(404, 'NOT_FOUND', 'Publicación no encontrada');
      }
      if (snapshot.get('author_id') !== uid) {
        throw new FirebaseContentError(403, 'FORBIDDEN', 'Solo el autor puede editar esta publicación');
      }
      const fields: Record<string, unknown> = { edited_at: now() };
      if (updates.title !== undefined) fields.title = updates.title;
      if (updates.content !== undefined) fields.content = updates.content.trim();
      if (updates.tags !== undefined) {
        fields.tags = updates.tags.map((raw) => {
          const name = raw.replace(/^#/, '').trim();
          return { name, slug: tagSlug(name) };
        }).filter((tag) => tag.slug);
      }
      await reference.update(fields);
    },

    async deletePost(id, uid, admin) {
      const reference = posts.doc(id);
      const snapshot = await reference.get();
      if (!snapshot.exists || snapshot.get('deleted_at')) {
        throw new FirebaseContentError(404, 'NOT_FOUND', 'Publicación no encontrada');
      }
      if (snapshot.get('author_id') !== uid && !admin) {
        throw new FirebaseContentError(403, 'FORBIDDEN', 'No tienes permisos para eliminar esta publicación');
      }
      await reference.update({ deleted_at: now() });
    },

    async uploadPostMedia(id, uid, image) {
      const reference = posts.doc(id);
      const mediaId = `med_${randomUUID().replace(/-/g, '')}`;
      const key = `posts/${id}/${mediaId}.${image.extension}`;
      const entry = {
        id: mediaId,
        storage_key: key,
        mime_type: image.mimeType,
        size_bytes: image.bytes.byteLength,
        position: 0,
      };
      await firestore.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists || snapshot.get('deleted_at')) {
          throw new FirebaseContentError(404, 'NOT_FOUND', 'Publicación no encontrada');
        }
        if (snapshot.get('author_id') !== uid) {
          throw new FirebaseContentError(403, 'FORBIDDEN', 'Solo el autor puede adjuntar imágenes');
        }
        const media = Array.isArray(snapshot.get('media'))
          ? snapshot.get('media') as Array<Record<string, unknown>>
          : [];
        if (media.length >= 4) {
          throw new FirebaseContentError(400, 'BAD_REQUEST', 'Máximo 4 imágenes por publicación');
        }
        entry.position = media.length;
        transaction.update(reference, { media: [...media, entry] });
      });
      try {
        await bucket.file(key).save(Buffer.from(image.bytes), {
          metadata: { contentType: image.mimeType, cacheControl: 'public, max-age=604800, immutable' },
        });
      } catch (error) {
        await firestore.runTransaction(async (transaction) => {
          const snapshot = await transaction.get(reference);
          if (!snapshot.exists) return;
          const media = (snapshot.get('media') as Array<Record<string, unknown>> || [])
            .filter((item) => item.id !== mediaId);
          transaction.update(reference, { media });
        });
        throw error;
      }
      return {
        id: mediaId,
        url: `/api/v1/posts/media/${encodeURIComponent(key)}`,
        mimeType: image.mimeType,
        sizeBytes: image.bytes.byteLength,
        exifStripped: true,
      };
    },

    async getMedia(key) {
      const file = bucket.file(key);
      try {
        const [[bytes], metadataResponse] = await Promise.all([file.download(), file.getMetadata()]);
        const metadata = metadataResponse[0] as Record<string, unknown>;
        return { bytes: new Uint8Array(bytes), contentType: String(metadata.contentType || 'application/octet-stream') };
      } catch (error) {
        const code = (error as { code?: number }).code;
        if (code === 404) return null;
        throw error;
      }
    },

    async listComments(postId, viewer, limit, offset) {
      const post = await getVisiblePost(postId, viewer);
      if (!post) throw new FirebaseContentError(404, 'NOT_FOUND', 'Publicación no encontrada');
      const snapshot = await comments.where('post_id', '==', postId).orderBy('created_at', 'asc').limit(500).get();
      let visible = snapshot.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }) as FirebasePostRecord)
        .filter((item) => !item.deleted_at && item.moderation_status === 'active');
      if (viewer) {
        const blocks = await firestore.collection('user_blocks')
          .where('blocker_id', '==', viewer.uid).get();
        const blocked = new Set(blocks.docs.map((doc) => String(doc.get('blocked_id'))));
        visible = visible.filter((item) => !blocked.has(item.author_id));
      }
      const page = visible.slice(offset, offset + limit);
      return Promise.all(page.map((item) => formatComment(item, viewer)));
    },

    async createComment(postId, user, input) {
      const post = await getVisiblePost(postId, user);
      if (!post || post.moderation_status !== 'active') {
        throw new FirebaseContentError(404, 'NOT_FOUND', 'Publicación no encontrada');
      }
      const blockedByAuthor = post.author_id === user.uid
        ? null
        : await firestore.collection('user_blocks')
            .where('blocker_id', '==', post.author_id)
            .where('blocked_id', '==', user.uid)
            .limit(1)
            .get();
      const blockedByUser = post.author_id === user.uid
        ? null
        : await firestore.collection('user_blocks')
            .where('blocker_id', '==', user.uid)
            .where('blocked_id', '==', post.author_id)
            .limit(1)
            .get();
      if (blockedByAuthor?.size || blockedByUser?.size) {
        throw new FirebaseContentError(403, 'FORBIDDEN', 'No puedes comentar en esta publicación');
      }
      let parentAuthorId: string | null = null;
      if (input.parentCommentId) {
        const parent = await comments.doc(input.parentCommentId).get();
        if (!parent.exists || parent.get('post_id') !== postId || parent.get('deleted_at')) {
          throw new FirebaseContentError(404, 'NOT_FOUND', 'Comentario padre no encontrado');
        }
        parentAuthorId = String(parent.get('author_id'));
      }
      const id = `cmt_${randomUUID().replace(/-/g, '')}`;
      const anonymousAlias = input.identityMode === 'anonymous'
        ? `Anónimo #${Math.floor(1000 + Math.random() * 9000)}`
        : null;
      const record = {
        id,
        post_id: postId,
        parent_comment_id: input.parentCommentId ?? null,
        author_id: user.uid,
        author_profile: { username: user.username, displayName: user.displayName, pseudonym: user.pseudonym, avatarUrl: user.avatarUrl },
        identity_mode: input.identityMode,
        anonymous_alias: anonymousAlias,
        content: input.content.trim(),
        reaction_count: 0,
        moderation_status: 'active',
        deleted_at: null,
        edited_at: null,
        created_at: now(),
      };
      const batch = firestore.batch();
      batch.create(comments.doc(id), record);
      batch.update(posts.doc(postId), {
        comment_count: FieldValue.increment(1),
        unique_interactor_count: FieldValue.increment(1),
      });
      await batch.commit();
      const comment = await formatComment(record as FirebasePostRecord, user);
      let notification: FirebaseNotificationInput | undefined;
      const actorLabel = input.identityMode === 'anonymous'
        ? anonymousAlias || 'Alguien anónimo'
        : input.identityMode === 'pseudonym'
          ? user.pseudonym || 'Un vecino'
          : `@${user.username}`;
      if (parentAuthorId && parentAuthorId !== user.uid) {
        notification = {
          userId: parentAuthorId,
          type: 'reply',
          title: 'Nueva respuesta a tu comentario',
          body: `${actorLabel} respondió: "${input.content.slice(0, 70)}"`,
          data: { postId, commentId: id },
          dedupKey: `reply:${id}`,
        };
      } else if (post.author_id !== user.uid) {
        notification = {
          userId: String(post.author_id),
          type: 'comment',
          title: 'Nuevo comentario en tu publicación',
          body: `${actorLabel} comentó: "${input.content.slice(0, 70)}"`,
          data: { postId, commentId: id },
          dedupKey: `comment:${id}`,
        };
      }
      return {
        comment: { ...comment, parentCommentId: input.parentCommentId ?? null, createdAt: record.created_at },
        notification,
      };
    },

    async updateComment(id, uid, content) {
      const reference = comments.doc(id);
      const snapshot = await reference.get();
      if (!snapshot.exists || snapshot.get('deleted_at')) {
        throw new FirebaseContentError(404, 'NOT_FOUND', 'Comentario no encontrado');
      }
      if (snapshot.get('author_id') !== uid) {
        throw new FirebaseContentError(403, 'FORBIDDEN', 'Solo el autor puede editar este comentario');
      }
      await reference.update({ content, edited_at: now() });
    },

    async deleteComment(id, uid, admin) {
      const reference = comments.doc(id);
      const snapshot = await reference.get();
      if (!snapshot.exists || snapshot.get('deleted_at')) {
        throw new FirebaseContentError(404, 'NOT_FOUND', 'Comentario no encontrado');
      }
      if (snapshot.get('author_id') !== uid && !admin) {
        throw new FirebaseContentError(403, 'FORBIDDEN', 'No autorizado para eliminar este comentario');
      }
      const postId = String(snapshot.get('post_id'));
      await firestore.runTransaction(async (transaction) => {
        const [comment, post] = await Promise.all([
          transaction.get(reference),
          transaction.get(posts.doc(postId)),
        ]);
        if (!comment.exists || comment.get('deleted_at')) return;
        transaction.update(reference, { deleted_at: now() });
        if (post.exists) {
          transaction.update(posts.doc(postId), {
            comment_count: Math.max(0, Number(post.get('comment_count') || 0) - 1),
          });
        }
      });
    },

    async react(uid, targetType, targetId, reactionType) {
      const target = (targetType === 'post' ? posts : comments).doc(targetId);
      const ref = reactions.doc(reactionId(targetType, targetId, uid));
      const outcome = await firestore.runTransaction(async (transaction) => {
        const targetSnapshot = await transaction.get(target);
        const reactionSnapshot = await transaction.get(ref);
        if (!targetSnapshot.exists || targetSnapshot.get('deleted_at')) {
          throw new FirebaseContentError(404, 'NOT_FOUND', targetType === 'post' ? 'Publicación no encontrada' : 'Comentario no encontrado');
        }
        const previous = reactionSnapshot.exists ? String(reactionSnapshot.get('reaction_type')) : null;
        if (previous === reactionType) {
          return {
            response: { reacted: true, reactionType, unchanged: true },
            notificationUserId: null,
          };
        }
        const count = Number(targetSnapshot.get('reaction_count') || 0) + (previous ? 0 : 1);
        const score = Number(targetSnapshot.get('upvote_count') || 0) +
          reactionScore(reactionType) - (previous ? reactionScore(previous) : 0);
        transaction.set(ref, { user_id: uid, target_type: targetType, target_id: targetId, reaction_type: reactionType, updated_at: now() });
        transaction.update(target, targetType === 'post'
          ? { reaction_count: count, upvote_count: score, unique_interactor_count: Number(targetSnapshot.get('unique_interactor_count') || 0) + (previous ? 0 : 1) }
          : { reaction_count: count });
        return {
          response: targetType === 'post'
            ? { reacted: true, reactionType, reactionCount: count, upvoteCount: score }
            : { reacted: true, reactionType, reactionCount: count },
          notificationUserId:
            targetType === 'post' && !previous && reactionType !== 'downvote' &&
              targetSnapshot.get('author_id') !== uid
              ? String(targetSnapshot.get('author_id'))
              : null,
        };
      });
      return {
        response: outcome.response,
        ...(outcome.notificationUserId
          ? {
              notification: {
                userId: outcome.notificationUserId,
                type: 'reaction' as const,
                title: 'Nueva reacción',
                body: 'Alguien reaccionó a tu publicación en RUMORA',
                data: { postId: targetId },
                dedupKey: `rxn:post:${targetId}`,
              },
            }
          : {}),
      };
    },

    async removeReaction(uid, targetType, targetId) {
      const target = (targetType === 'post' ? posts : comments).doc(targetId);
      const ref = reactions.doc(reactionId(targetType, targetId, uid));
      return firestore.runTransaction(async (transaction) => {
        const targetSnapshot = await transaction.get(target);
        const reactionSnapshot = await transaction.get(ref);
        if (!targetSnapshot.exists || targetSnapshot.get('deleted_at')) {
          throw new FirebaseContentError(404, 'NOT_FOUND', 'Recurso no encontrado');
        }
        const previous = reactionSnapshot.exists ? String(reactionSnapshot.get('reaction_type')) : null;
        const count = Math.max(0, Number(targetSnapshot.get('reaction_count') || 0) - (previous ? 1 : 0));
        const score = Number(targetSnapshot.get('upvote_count') || 0) - (previous ? reactionScore(previous) : 0);
        if (reactionSnapshot.exists) transaction.delete(ref);
        transaction.update(target, targetType === 'post'
          ? { reaction_count: count, upvote_count: score, unique_interactor_count: Math.max(0, Number(targetSnapshot.get('unique_interactor_count') || 0) - (previous ? 1 : 0)) }
          : { reaction_count: count });
        return targetType === 'post'
          ? { reacted: false, reactionCount: count, upvoteCount: score }
          : { reacted: false, reactionCount: count };
      });
    },

    async getPoll(id, viewer) {
      const poll = await polls.doc(id).get();
      if (!poll.exists) return null;
      const post = await getVisiblePost(String(poll.get('post_id')), viewer);
      if (!post) return null;
      return readPoll(id, viewer?.uid ?? null);
    },

    async votePoll(id, uid, optionId) {
      const reference = polls.doc(id);
      const currentPoll = await reference.get();
      if (!currentPoll.exists) throw new FirebaseContentError(404, 'NOT_FOUND', 'Encuesta no encontrada');
      const viewer = await loadUser(uid);
      if (!(await getVisiblePost(String(currentPoll.get('post_id')), viewer))) {
        throw new FirebaseContentError(404, 'NOT_FOUND', 'Encuesta no encontrada');
      }
      await firestore.runTransaction(async (transaction) => {
        const poll = await transaction.get(reference);
        if (!poll.exists) throw new FirebaseContentError(404, 'NOT_FOUND', 'Encuesta no encontrada');
        const data = poll.data()!;
        const options = [...(data.options as Array<Record<string, unknown>>)];
        const closesAt = data.closes_at as string | null;
        if (data.is_closed === true || (closesAt && new Date(closesAt).getTime() <= Date.now())) {
          throw new FirebaseContentError(403, 'FORBIDDEN', 'Esta encuesta ya está cerrada');
        }
        const index = options.findIndex((option) => option.id === optionId);
        if (index < 0) throw new FirebaseContentError(400, 'BAD_REQUEST', 'Opción inválida para esta encuesta');
        const voteRef = reference.collection('votes').doc(uid);
        const existing = await transaction.get(voteRef);
        const oldOptionId = existing.exists ? String(existing.get('option_id')) : null;
        if (oldOptionId && oldOptionId !== optionId && !(data.allow_vote_change === true || data.allow_vote_change === 1)) {
          throw new FirebaseContentError(409, 'CONFLICT', 'Esta encuesta no permite cambiar el voto');
        }
        if (oldOptionId !== optionId) {
          if (oldOptionId) {
            const old = options.find((option) => option.id === oldOptionId);
            if (old) old.vote_count = Math.max(0, Number(old.vote_count || 0) - 1);
          }
          options[index]!.vote_count = Number(options[index]!.vote_count || 0) + 1;
          transaction.set(voteRef, { option_id: optionId, user_id: uid, updated_at: now() });
          transaction.update(reference, {
            options,
            total_votes: Number(data.total_votes || 0) + (oldOptionId ? 0 : 1),
          });
        }
      });
      const result = await readPoll(id, uid);
      if (!result) throw new FirebaseContentError(404, 'NOT_FOUND', 'Encuesta no encontrada');
      return result;
    },

    async closePoll(id, uid, admin) {
      const reference = polls.doc(id);
      const poll = await reference.get();
      if (!poll.exists) throw new FirebaseContentError(404, 'NOT_FOUND', 'Encuesta no encontrada');
      if (poll.get('author_id') !== uid && !admin) {
        throw new FirebaseContentError(403, 'FORBIDDEN', 'Solo el autor puede cerrar la encuesta');
      }
      await reference.update({ is_closed: true });
      return (await readPoll(id, uid))!;
    },

    async getFeed(viewer, tab, period, limit, offset, location) {
      if (tab === 'following' && !viewer) {
        return { tab, period, items: [], hasMore: false, message: 'Inicia sesión para ver tu feed de Siguiendo' };
      }
      const filters = { viewer, limit: 500, offset: 0 };
      const listed = await this.listPosts(filters);
      const cutoff = period === 'day' ? Date.now() - 86_400_000 : period === 'week' ? Date.now() - 604_800_000 : 0;
      let candidates = listed.posts.filter((post) => !cutoff || new Date(String(post.createdAt)).getTime() >= cutoff);
      if (tab === 'following' && viewer) {
        const follows = await firestore.collection('follows').where('follower_id', '==', viewer.uid).get();
        const followed = new Set(follows.docs.map((doc) => String(doc.get('target_id'))));
        candidates = candidates.filter((post) => {
          const author = post.author as Record<string, unknown>;
          return (author.identityMode === 'public' && followed.has(String(author.authorId))) ||
            (Boolean((post.community as Record<string, unknown> | null)?.id) && followed.has(String((post.community as Record<string, unknown>).id)));
        });
      } else if (tab === 'top') {
        candidates.sort((left, right) => Number(right.upvoteCount || 0) - Number(left.upvoteCount || 0));
      }
      const items: Array<Record<string, unknown>> = candidates.slice(offset, offset + limit).map((post) => ({
        itemType: 'post',
        recommendationReason: null,
        post,
      }));
      const [user, preferences] = viewer
        ? await Promise.all([
            loadUser(viewer.uid),
            firestore.collection('user_preferences').doc(viewer.uid).get(),
          ])
        : [null, null];
      const allowLocationRecommendations = preferences?.get('allow_location_recommendations') !== false &&
        preferences?.get('allow_location_recommendations') !== 0;
      const municipalityId = location.municipalityId || user?.municipalityId || 'loc_bucaramanga';
      const barrioId = location.barrioId ?? (allowLocationRecommendations ? user?.barrioId ?? null : null);
      const universityId = location.universityId ?? (allowLocationRecommendations ? user?.universityId ?? null : null);

      if (items.length >= 8) {
        const frequencyConfig = await firestore.collection('platform_config').doc('ad_frequency_min_posts').get();
        const configuredInterval = Number(frequencyConfig.get('value_json') || 9);
        const adInterval = Number.isFinite(configuredInterval)
          ? Math.max(8, Math.min(12, Math.floor(configuredInterval)))
          : 9;
        const [adSnapshot, advertiserSnapshot] = await Promise.all([
          firestore.collection('advertisements').where('status', '==', 'active').limit(1000).get(),
          firestore.collection('advertisers').where('status', '==', 'approved').limit(1000).get(),
        ]);
        const advertisers = new Map(
          advertiserSnapshot.docs.map((document) => [document.id, document.data()])
        );
        const currentTime = Date.now();
        const toMillis = (value: unknown) => {
          if (typeof value === 'string' || typeof value === 'number') {
            const parsed = new Date(value).getTime();
            return Number.isFinite(parsed) ? parsed : 0;
          }
          if (value && typeof value === 'object' && 'toDate' in value) {
            return (value as { toDate(): Date }).toDate().getTime();
          }
          return 0;
        };
        const eligible: Array<Record<string, unknown> & { id: string }> = adSnapshot.docs
          .map((document) => ({ id: document.id, ...document.data() } as Record<string, unknown> & { id: string }))
          .filter((ad) => {
            const advertiser = advertisers.get(String(ad.advertiser_id));
            const startsAt = ad.starts_at ? toMillis(ad.starts_at) : null;
            const endsAt = ad.ends_at ? toMillis(ad.ends_at) : null;
            return advertiser &&
              (!startsAt || startsAt <= currentTime) &&
              (!endsAt || endsAt >= currentTime) &&
              (!ad.target_municipality_id || ad.target_municipality_id === municipalityId);
          })
          .sort((left, right) => {
            const locationRank = (ad: Record<string, unknown>) =>
              ad.target_barrio_id && ad.target_barrio_id === barrioId ? 0 :
                ad.target_university_id && ad.target_university_id === universityId ? 1 : 2;
            return locationRank(left) - locationRank(right) ||
              Number(left.impression_count || 0) - Number(right.impression_count || 0);
          });
        const userHash = createHash('sha256')
          .update(`${analyticsSalt()}:${viewer?.uid ?? location.anonymousId}`)
          .digest('hex');
        const frequencyWindow = new Date(currentTime - 86_400_000).toISOString();
        const eligibleAds = [];
        for (const ad of eligible) {
          const cap = Math.max(1, Number(ad.frequency_cap_per_user_day) || 3);
          const impressions = await firestore.collection('ad_events')
            .where('ad_id', '==', ad.id)
            .where('user_hash', '==', userHash)
            .where('event_type', '==', 'impression')
            .where('created_at', '>=', frequencyWindow)
            .get();
          if (impressions.size < cap) eligibleAds.push(ad);
          if (eligibleAds.length === 3) break;
        }

        for (
          let position = adInterval, adIndex = 0;
          position < items.length && adIndex < eligibleAds.length;
          position += adInterval + 1, adIndex++
        ) {
          const ad = eligibleAds[adIndex]!;
          const advertiser = advertisers.get(String(ad.advertiser_id))!;
          items.splice(position, 0, {
            itemType: 'ad',
            ad: {
              id: ad.id,
              isSponsored: true,
              label: 'Publicidad local',
              title: ad.title,
              body: ad.body,
              imageUrl: ad.image_url ?? null,
              ctaLabel: ad.cta_label,
              targetUrl: ad.target_url,
              advertiser: {
                businessName: advertiser.business_name,
                category: advertiser.category,
                logoUrl: advertiser.logo_url ?? null,
              },
            },
          });
        }
      }

      return {
        tab,
        period,
        locationContext: {
          municipalityId,
          barrioId,
          universityId,
        },
        items,
        hasMore: candidates.length > offset + limit,
      };
    },
  };
}

interface FirebasePostRecord {
  [key: string]: any;
  id: string;
  author_id: string;
  identity_mode: string;
  created_at: string;
  content: string;
}
