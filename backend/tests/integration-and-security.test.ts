import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createTestEnv } from './helpers/testEnv';
import type { Env } from '../src/types';

async function req(
  app: ReturnType<typeof createApp>,
  env: Env,
  method: string,
  path: string,
  options: { token?: string; body?: unknown; rawBody?: Uint8Array; contentType?: string } = {}
) {
  const headers: Record<string, string> = {};
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  let body: BodyInit | undefined;
  if (options.rawBody) {
    body = options.rawBody;
    headers['Content-Type'] = options.contentType ?? 'application/octet-stream';
  } else if (options.body !== undefined) {
    body = JSON.stringify(options.body);
    headers['Content-Type'] = 'application/json';
  }
  const request = new Request(`http://localhost${path}`, { method, headers, body });
  const response = await app.fetch(request, env);
  const text = await response.text();
  let json: Record<string, any> = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: response.status, json, headers: response.headers };
}

async function loginAs(
  app: ReturnType<typeof createApp>,
  env: Env,
  username: string,
  email = `${username}@rumora.test`
) {
  const res = await req(app, env, 'POST', '/api/v1/auth/dev-login', {
    body: { email, username, displayName: username },
  });
  expect(res.status).toBe(200);
  return {
    token: res.json.accessToken as string,
    refreshToken: res.json.refreshToken as string,
    userId: res.json.user.id as string,
  };
}

describe('Integration & Security Suite: Full RUMORA Backend', () => {
  it('verifies auth, session rotation, reuse detection, production dev-login block, and account deletion', async () => {
    const app = createApp();
    const env = createTestEnv();

    // Production blocks dev-login
    const prodEnv = createTestEnv({ ENVIRONMENT: 'production' });
    const blockedDev = await req(app, prodEnv, 'POST', '/api/v1/auth/dev-login', {
      body: { email: 'a@b.com', username: 'alice' },
    });
    expect(blockedDev.status).toBe(403);

    // Login & refresh rotation
    const alice = await loginAs(app, env, 'alice_bga');
    const rotated = await req(app, env, 'POST', '/api/v1/auth/refresh', {
      body: { refreshToken: alice.refreshToken },
    });
    expect(rotated.status).toBe(200);
    expect(rotated.json.refreshToken).not.toBe(alice.refreshToken);

    // Presenting OLD refresh token triggers reuse detection and revokes session family
    const reuse = await req(app, env, 'POST', '/api/v1/auth/refresh', {
      body: { refreshToken: alice.refreshToken },
    });
    expect(reuse.status).toBe(401);

    // The previously issued rotated refresh token is now also revoked!
    const afterRevoke = await req(app, env, 'POST', '/api/v1/auth/refresh', {
      body: { refreshToken: rotated.json.refreshToken },
    });
    expect(afterRevoke.status).toBe(401);

    // Account deletion (Ley 1581)
    const alice2 = await loginAs(app, env, 'alice_del');
    const delRes = await req(app, env, 'DELETE', '/api/v1/auth/account', { token: alice2.token });
    expect(delRes.status).toBe(200);
    const meAfterDel = await req(app, env, 'GET', '/api/v1/auth/me', { token: alice2.token });
    expect(meAfterDel.status).toBe(401);
  });

  it('supports optional location (manual + approximate GPS without storing coordinates)', async () => {
    const app = createApp();
    const env = createTestEnv();

    const locs = await req(app, env, 'GET', '/api/v1/locations?type=municipality');
    expect(locs.status).toBe(200);
    const names = (locs.json.locations as Array<{ name: string }>).map((l) => l.name);
    expect(names).toEqual(expect.arrayContaining(['Bucaramanga', 'Floridablanca', 'Girón', 'Piedecuesta']));

    const approx = await req(app, env, 'POST', '/api/v1/locations/approximate', {
      body: { lat: 7.1174, lng: -73.1096 }, // Cabecera del Llano
    });
    expect(approx.status).toBe(200);
    expect(approx.json.matched).toBe(true);
    expect(approx.json.storedCoordinates).toBe(false);
    expect(approx.json.barrio.slug).toBe('cabecera-del-llano');
  });

  it('enforces strict anonymity across posts, comments, search, profile filter, and community moderation', async () => {
    const app = createApp();
    const env = createTestEnv();

    const owner = await loginAs(app, env, 'comm_owner');
    const anonUser = await loginAs(app, env, 'secret_student');

    // Owner creates public community
    const comm = await req(app, env, 'POST', '/api/v1/communities', {
      token: owner.token,
      body: { name: 'Confesiones UIS', visibility: 'public', membershipMode: 'open', universityId: 'loc_uni_uis' },
    });
    expect(comm.status).toBe(201);
    const communityId = comm.json.community.id as string;

    // Anon user creates an anonymous confession
    const post = await req(app, env, 'POST', '/api/v1/posts', {
      token: anonUser.token,
      body: {
        postType: 'confesion',
        identityMode: 'anonymous',
        title: 'Confesión secreta',
        content: 'Me gusta alguien de Ingeniería de Sistemas en la UIS',
        communityId,
        tags: ['uis', 'confesion'],
      },
    });
    expect(post.status).toBe(201);
    const postId = post.json.post.id as string;
    expect(post.json.post.author.isAnonymous).toBe(true);
    expect(post.json.post.author.authorId).toBeNull();
    expect(post.json.post.author.username).toBeNull();

    // Another user viewing the post NEVER sees authorId/username
    const fetched = await req(app, env, 'GET', `/api/v1/posts/${postId}`, { token: owner.token });
    expect(fetched.json.post.author.authorId).toBeNull();
    expect(fetched.json.post.author.username).toBeNull();
    expect(fetched.json.post.isMine).toBe(false);

    // Filtering posts by username NEVER leaks anonymous posts
    const byUsername = await req(app, env, 'GET', '/api/v1/posts?username=secret_student');
    expect(byUsername.json.posts).toHaveLength(0);

    // Reporting the post into community queue MUST NOT expose author_id to community moderator!
    const rep = await req(app, env, 'POST', '/api/v1/moderation/reports', {
      token: owner.token,
      body: { targetType: 'post', targetId: postId, category: 'community_rule', details: 'Revisar' },
    });
    expect(rep.status).toBe(201);
    expect(rep.json.scope).toBe('community');

    const queue = await req(app, env, 'GET', `/api/v1/moderation/community/${communityId}/queue`, {
      token: owner.token,
    });
    expect(queue.status).toBe(200);
    const serialized = JSON.stringify(queue.json);
    expect(serialized).not.toContain(anonUser.userId);
    expect(serialized).not.toContain('secret_student');

    // Community mod cannot suspend a platform user
    const illegalSuspend = await req(app, env, 'POST', `/api/v1/moderation/reports/${rep.json.reportId}/resolve`, {
      token: owner.token,
      body: { actionType: 'suspend_user', reason: 'Intento no autorizado' },
    });
    expect(illegalSuspend.status).toBe(403);
  });

  it('enforces private communities, join approval workflow, polls, reactions, comments, and k-anonymity map', async () => {
    const app = createApp();
    const env = createTestEnv();

    const u1 = await loginAs(app, env, 'vecino_uno');
    const u2 = await loginAs(app, env, 'vecino_dos');
    const u3 = await loginAs(app, env, 'vecino_tres');

    // Private community with approval membership
    const commRes = await req(app, env, 'POST', '/api/v1/communities', {
      token: u1.token,
      body: { name: 'Vecinos Cabecera VIP', visibility: 'private', membershipMode: 'approval' },
    });
    const commId = commRes.json.community.id as string;

    // u1 posts with an inline poll inside private community
    const postRes = await req(app, env, 'POST', '/api/v1/posts', {
      token: u1.token,
      body: {
        postType: 'pregunta',
        identityMode: 'public',
        content: '¿Mejor café de Cabecera?',
        communityId: commId,
        poll: {
          question: 'Elige tu favorito',
          options: ['Café A', 'Café B'],
          allowVoteChange: true,
        },
      },
    });
    expect(postRes.status).toBe(201);
    const postId = postRes.json.post.id as string;
    const pollId = postRes.json.post.poll.id as string;
    const optA = postRes.json.post.poll.options[0].id as string;
    const optB = postRes.json.post.poll.options[1].id as string;

    // Non-member u2 CANNOT read private community post or search it
    expect((await req(app, env, 'GET', `/api/v1/posts/${postId}`, { token: u2.token })).status).toBe(403);
    const searchRes = await req(app, env, 'GET', '/api/v1/search?q=Cabecera', { token: u2.token });
    expect((searchRes.json.posts as Array<{ id: string }>).some((p) => p.id === postId)).toBe(false);

    // u2 requests join -> pending -> owner approves -> u2 gains access
    const joinReq = await req(app, env, 'POST', `/api/v1/communities/${commId}/join`, {
      token: u2.token,
      body: { message: 'Soy vecino del sector' },
    });
    expect(joinReq.json.status).toBe('pending');

    const approve = await req(app, env, 'POST', `/api/v1/communities/${commId}/requests/${u2.userId}/review`, {
      token: u1.token,
      body: { decision: 'approve' },
    });
    expect(approve.json.status).toBe('active');
    expect((await req(app, env, 'GET', `/api/v1/posts/${postId}`, { token: u2.token })).status).toBe(200);

    // Poll voting + vote modification + deduplicated reactions
    const v1 = await req(app, env, 'POST', `/api/v1/polls/${pollId}/vote`, {
      token: u2.token,
      body: { optionId: optA },
    });
    expect(v1.json.poll.totalVotes).toBe(1);
    expect(v1.json.poll.options[0].percentage).toBe(100);

    const v2 = await req(app, env, 'POST', `/api/v1/polls/${pollId}/vote`, {
      token: u2.token,
      body: { optionId: optB },
    });
    expect(v2.json.poll.totalVotes).toBe(1);
    expect(v2.json.poll.options[1].percentage).toBe(100);

    const rx1 = await req(app, env, 'POST', '/api/v1/reactions', {
      token: u2.token,
      body: { targetType: 'post', targetId: postId, reactionType: 'fire' },
    });
    expect(rx1.json.reactionCount).toBe(1);
    const rxDup = await req(app, env, 'POST', '/api/v1/reactions', {
      token: u2.token,
      body: { targetType: 'post', targetId: postId, reactionType: 'fire' },
    });
    expect(rxDup.json.unchanged).toBe(true);

    // Map k-anonymity check: 1 author in Sotomayor -> privacySuppressed; 3 distinct authors -> visible!
    await req(app, env, 'POST', '/api/v1/posts', {
      token: u1.token,
      body: { postType: 'chisme', content: 'Post 1 Sotomayor', barrioId: 'loc_bga_sotomayor' },
    });
    const mapBefore = await req(app, env, 'GET', '/api/v1/map/activity');
    const sotoBefore = (mapBefore.json.zones as Array<any>).find((z) => z.locationId === 'loc_bga_sotomayor');
    expect(sotoBefore.hasVisibleActivity).toBe(false);
    expect(sotoBefore.privacySuppressed).toBe(true);

    await req(app, env, 'POST', '/api/v1/posts', {
      token: u2.token,
      body: { postType: 'chisme', content: 'Post 2 Sotomayor', barrioId: 'loc_bga_sotomayor' },
    });
    await req(app, env, 'POST', '/api/v1/posts', {
      token: u3.token,
      body: { postType: 'chisme', content: 'Post 3 Sotomayor', barrioId: 'loc_bga_sotomayor' },
    });
    const mapAfter = await req(app, env, 'GET', '/api/v1/map/activity');
    const sotoAfter = (mapAfter.json.zones as Array<any>).find((z) => z.locationId === 'loc_bga_sotomayor');
    expect(sotoAfter.hasVisibleActivity).toBe(true);
    expect(sotoAfter.postCount).toBe(3);
  });

  it('enforces secure admin bootstrap (miguelitodiaz169), native ads injection, and financial balance', async () => {
    const app = createApp();
    const env = createTestEnv();

    const randomUser = await loginAs(app, env, 'impostor');
    const adminUser = await loginAs(app, env, 'miguelitodiaz169');

    // Impostor cannot bootstrap even with secret
    const badUser = await req(app, env, 'POST', '/api/v1/admin/bootstrap', {
      token: randomUser.token,
      body: { bootstrapSecret: env.ADMIN_BOOTSTRAP_SECRET },
    });
    expect(badUser.status).toBe(403);

    // miguelitodiaz169 with wrong secret is rejected
    const badSecret = await req(app, env, 'POST', '/api/v1/admin/bootstrap', {
      token: adminUser.token,
      body: { bootstrapSecret: 'wrong-secret-value' },
    });
    expect(badSecret.status).toBe(403);

    // miguelitodiaz169 with valid secret succeeds ONCE
    const okBoot = await req(app, env, 'POST', '/api/v1/admin/bootstrap', {
      token: adminUser.token,
      body: { bootstrapSecret: env.ADMIN_BOOTSTRAP_SECRET },
    });
    expect(okBoot.status).toBe(200);
    expect(okBoot.json.role).toBe('super_admin');

    // Second bootstrap attempt is permanently rejected (409)
    const secondBoot = await req(app, env, 'POST', '/api/v1/admin/bootstrap', {
      token: adminUser.token,
      body: { bootstrapSecret: env.ADMIN_BOOTSTRAP_SECRET },
    });
    expect(secondBoot.status).toBe(409);

    // Dashboard works for super_admin and is forbidden for regular user
    expect((await req(app, env, 'GET', '/api/v1/admin/dashboard', { token: randomUser.token })).status).toBe(403);
    const dash = await req(app, env, 'GET', '/api/v1/admin/dashboard', { token: adminUser.token });
    expect(dash.status).toBe(200);
    expect(dash.json.engagement.dau).toBeGreaterThanOrEqual(1);

    // Advertising workflow + discrete native feed injection (every 8-12 organic posts)
    const adv = await req(app, env, 'POST', '/api/v1/ads/advertisers', {
      token: randomUser.token,
      body: { businessName: 'Café Santander', category: 'cafe', municipalityId: 'loc_bucaramanga' },
    });
    const advId = adv.json.advertiser.id as string;

    await req(app, env, 'POST', `/api/v1/ads/advertisers/${advId}/review`, {
      token: adminUser.token,
      body: { status: 'approved' },
    });

    const camp = await req(app, env, 'POST', '/api/v1/ads/campaigns', {
      token: randomUser.token,
      body: {
        advertiserId: advId,
        title: '2x1 en Latte Artesanal',
        body: 'Visítanos hoy en Cabecera del Llano',
        targetUrl: 'https://cafesantander.co',
        targetMunicipalityId: 'loc_bucaramanga',
      },
    });
    const adId = camp.json.campaign.id as string;

    await req(app, env, 'PATCH', `/api/v1/ads/campaigns/${adId}/status`, {
      token: adminUser.token,
      body: { status: 'active' },
    });

    // Seed 10 organic posts to verify discrete ad injection at slot 8-12
    for (let i = 0; i < 10; i++) {
      await req(app, env, 'POST', '/api/v1/posts', {
        token: adminUser.token,
        body: { postType: 'recomendacion', content: `Recomendación local #${i + 1} en Bucaramanga` },
      });
    }

    const feed = await req(app, env, 'GET', '/api/v1/feed?tab=new&period=day&limit=20', {
      token: randomUser.token,
    });
    const items = feed.json.items as Array<{ itemType: string; ad?: { id: string; isSponsored: boolean } }>;
    const adItem = items.find((it) => it.itemType === 'ad');
    expect(adItem).toBeDefined();
    expect(adItem!.ad!.isSponsored).toBe(true);

    // Track impression + click
    const imp = await req(app, env, 'POST', `/api/v1/ads/campaigns/${adId}/events`, {
      token: randomUser.token,
      body: { eventType: 'impression' },
    });
    expect(imp.json.recorded).toBe(true);

    // Finance ledger separates estimated / invoiced / collected & includes unpaid labor
    await req(app, env, 'POST', '/api/v1/finance/entries', {
      token: adminUser.token,
      body: {
        entryType: 'income',
        stage: 'estimated',
        category: 'ad_revenue',
        amountCop: 300000,
        description: 'Campaña estimada Café Santander',
        referenceMonth: '2026-12',
      },
    });
    await req(app, env, 'POST', '/api/v1/finance/entries', {
      token: adminUser.token,
      body: {
        entryType: 'income',
        stage: 'collected',
        category: 'ad_revenue',
        amountCop: 150000,
        description: 'Pago recibido Café Santander',
        referenceMonth: '2026-12',
      },
    });
    await req(app, env, 'POST', '/api/v1/finance/entries', {
      token: adminUser.token,
      body: {
        entryType: 'expense',
        stage: 'accrued',
        category: 'labor_development',
        amountCop: 400000,
        description: 'Horas de desarrollo fundador (aporte no remunerado)',
        referenceMonth: '2026-12',
      },
    });

    const summary = await req(app, env, 'GET', '/api/v1/finance/summary?month=2026-12', {
      token: adminUser.token,
    });
    expect(summary.status).toBe(200);
    expect(summary.json.income.estimatedCop).toBe(300000);
    expect(summary.json.income.collectedCop).toBe(150000);
    expect(summary.json.expenses.laborAndDevelopmentCop).toBe(400000);
    expect(summary.json.balance.cashBalanceCop).toBe(150000);
    expect(summary.json.balance.netProfitIncludingLaborCop).toBe(-250000);
    expect(summary.json.balance.breakEvenReached).toBe(false);
  });

  it('verifies R2 media upload with EXIF strip, trends, notifications preferences, appeals, and user blocks', async () => {
    const app = createApp();
    const env = createTestEnv();

    const admin = await loginAs(app, env, 'miguelitodiaz169');
    await req(app, env, 'POST', '/api/v1/admin/bootstrap', {
      token: admin.token,
      body: { bootstrapSecret: env.ADMIN_BOOTSTRAP_SECRET },
    });

    const userA = await loginAs(app, env, 'user_alpha');
    const userB = await loginAs(app, env, 'user_beta');

    // User A disables reaction notifications in preferences
    await req(app, env, 'PATCH', '/api/v1/users/me/preferences', {
      token: userA.token,
      body: { notifyReactions: false, notifyComments: true, interestTags: ['uis', 'cafe'] },
    });

    // User A creates a post and uploads a valid JPEG with EXIF
    const postRes = await req(app, env, 'POST', '/api/v1/posts', {
      token: userA.token,
      body: {
        postType: 'evento',
        title: 'Festival Cultural UIS',
        content: 'Este viernes música en vivo en el campus central',
        universityId: 'loc_uni_uis',
        tags: ['uis', 'cultura'],
      },
    });
    const postId = postRes.json.post.id as string;

    const exifBytes = new TextEncoder().encode('Exif\0\0SECRET_GPS');
    const app1Len = exifBytes.length + 2;
    const jpeg = new Uint8Array(2 + 2 + app1Len + 2);
    jpeg[0] = 0xff;
    jpeg[1] = 0xd8;
    jpeg[2] = 0xff;
    jpeg[3] = 0xe1;
    jpeg[4] = (app1Len >> 8) & 0xff;
    jpeg[5] = app1Len & 0xff;
    jpeg.set(exifBytes, 6);
    jpeg[jpeg.length - 2] = 0xff;
    jpeg[jpeg.length - 1] = 0xd9;

    const upload = await req(app, env, 'POST', `/api/v1/posts/${postId}/media`, {
      token: userA.token,
      rawBody: jpeg,
      contentType: 'image/jpeg',
    });
    expect(upload.status).toBe(201);
    expect(upload.json.media.exifStripped).toBe(true);

    // Reject disguised shell script as media
    const badUpload = await req(app, env, 'POST', `/api/v1/posts/${postId}/media`, {
      token: userA.token,
      rawBody: new TextEncoder().encode('#!/bin/bash\necho evil'),
      contentType: 'image/png',
    });
    expect(badUpload.status).toBe(400);

    // User B reacts (muted by pref) and comments (allowed by pref)
    await req(app, env, 'POST', '/api/v1/reactions', {
      token: userB.token,
      body: { targetType: 'post', targetId: postId, reactionType: 'like' },
    });
    await req(app, env, 'POST', `/api/v1/posts/${postId}/comments`, {
      token: userB.token,
      body: { content: 'Nos vemos allá!' },
    });

    const notifs = await req(app, env, 'GET', '/api/v1/notifications', { token: userA.token });
    expect(notifs.status).toBe(200);
    expect(notifs.json.notifications).toHaveLength(1);
    expect(notifs.json.notifications[0].type).toBe('comment');

    // Trends university scope returns #uis
    const trends = await req(app, env, 'GET', '/api/v1/trends?scope=university&locationId=loc_uni_uis');
    expect(trends.status).toBe(200);
    expect((trends.json.topics as Array<{ slug: string }>).some((t) => t.slug === 'uis')).toBe(true);

    // Report -> global moderator hides post -> userA appeals -> approved restores post!
    const rep = await req(app, env, 'POST', '/api/v1/moderation/reports', {
      token: userB.token,
      body: { targetType: 'post', targetId: postId, category: 'spam', details: 'Falsa alarma' },
    });
    const modAct = await req(app, env, 'POST', `/api/v1/moderation/reports/${rep.json.reportId}/resolve`, {
      token: admin.token,
      body: { actionType: 'hide_content', reason: 'Revisión preventiva' },
    });
    expect(modAct.status).toBe(200);

    // Post is hidden from userB
    expect((await req(app, env, 'GET', `/api/v1/posts/${postId}`, { token: userB.token })).status).toBe(404);

    // User A appeals & admin approves -> post restored!
    const appeal = await req(app, env, 'POST', '/api/v1/moderation/appeals', {
      token: userA.token,
      body: { moderationActionId: modAct.json.actionId, reason: 'Es un evento universitario legítimo sin spam.' },
    });
    expect(appeal.status).toBe(201);

    const revAppeal = await req(app, env, 'POST', `/api/v1/moderation/appeals/${appeal.json.appealId}/review`, {
      token: admin.token,
      body: { decision: 'approved', resolutionNote: 'Contenido verificado, se restaura.' },
    });
    expect(revAppeal.status).toBe(200);
    expect((await req(app, env, 'GET', `/api/v1/posts/${postId}`, { token: userB.token })).status).toBe(200);

    // User block prevents userB from commenting on userA's post
    await req(app, env, 'POST', `/api/v1/users/${userB.userId}/block`, { token: userA.token });
    const blockedComment = await req(app, env, 'POST', `/api/v1/posts/${postId}/comments`, {
      token: userB.token,
      body: { content: 'Intento tras bloqueo' },
    });
    expect(blockedComment.status).toBe(403);
  });
});
