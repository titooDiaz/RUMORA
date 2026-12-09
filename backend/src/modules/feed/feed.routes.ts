import { Hono } from 'hono';
import type { AppBindings } from '../../types';
import { hydratePostsForViewer, type RawPostRow } from '../posts/posts.routes';
import { scoreAndDiversifyPosts } from '../recommendations/recommendations.service';
import { sha256Hex } from '../../shared/crypto';

export const feedRoutes = new Hono<AppBindings>();

function getPeriodCutoffSql(period: string): string | null {
  if (period === 'day') return `datetime('now', '-1 day')`;
  if (period === 'week') return `datetime('now', '-7 days')`;
  return null; // 'all'
}

// GET /api/v1/feed?tab=top|new|following&period=day|week|all&limit=20&offset=0&municipalityId=...&barrioId=...&universityId=...
feedRoutes.get('/', async (c) => {
  const viewer = c.get('user');
  const tab = (c.req.query('tab') || 'top').toLowerCase();
  const period = (c.req.query('period') || 'week').toLowerCase();
  const limit = Math.min(30, Math.max(1, Number(c.req.query('limit') || 20)));
  const offset = Math.max(0, Number(c.req.query('offset') || 0));

  // Optional explicit location overrides (works even without login or GPS)
  let municipalityId = c.req.query('municipalityId') || null;
  let barrioId = c.req.query('barrioId') || null;
  let universityId = c.req.query('universityId') || null;
  let allowLocationRecommendations = true;
  const interestTags = new Set<string>();
  const followedUserIds = new Set<string>();
  const followedCommunityIds = new Set<string>();

  if (viewer) {
    const uRow = await c.env.DB.prepare(
      `SELECT municipality_id, barrio_id, university_id FROM users WHERE id = ?`
    )
      .bind(viewer.id)
      .first<{ municipality_id: string | null; barrio_id: string | null; university_id: string | null }>();
    municipalityId = municipalityId ?? uRow?.municipality_id ?? 'loc_bucaramanga';
    barrioId = barrioId ?? uRow?.barrio_id ?? null;
    universityId = universityId ?? uRow?.university_id ?? null;

    const pref = await c.env.DB.prepare(
      `SELECT interest_tags_json, allow_location_recommendations FROM user_preferences WHERE user_id = ?`
    )
      .bind(viewer.id)
      .first<{ interest_tags_json: string; allow_location_recommendations: number }>();
    if (pref) {
      allowLocationRecommendations = pref.allow_location_recommendations === 1;
      for (const tag of JSON.parse(pref.interest_tags_json || '[]') as string[]) {
        interestTags.add(tag.toLowerCase());
      }
    }

    const followsRes = await c.env.DB.prepare(
      `SELECT target_type, target_id FROM follows WHERE follower_id = ?`
    )
      .bind(viewer.id)
      .all<{ target_type: string; target_id: string }>();
    for (const f of followsRes.results ?? []) {
      if (f.target_type === 'user') followedUserIds.add(f.target_id);
      if (f.target_type === 'community') followedCommunityIds.add(f.target_id);
    }
  } else {
    municipalityId = municipalityId ?? 'loc_bucaramanga';
  }

  const clauses = [`p.deleted_at IS NULL`, `p.moderation_status = 'active'`];
  const params: unknown[] = [];

  // Private community visibility enforcement
  clauses.push(
    `(p.community_id IS NULL OR c.visibility = 'public' OR (? IS NOT NULL AND EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = p.community_id AND cm.user_id = ? AND cm.status = 'active')))`
  );
  params.push(viewer?.id ?? null, viewer?.id ?? null);

  // Exclude blocked users
  if (viewer) {
    clauses.push(`p.author_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?)`);
    params.push(viewer.id);
  }

  // Time filter (day | week | all)
  const cutoffSql = getPeriodCutoffSql(period);
  if (cutoffSql) {
    clauses.push(`p.created_at >= ${cutoffSql}`);
  }

  // Following tab filter: only posts from followed communities or public posts of followed users
  if (tab === 'following') {
    if (!viewer) {
      return c.json({ tab, period, items: [], hasMore: false, message: 'Inicia sesión para ver tu feed de Siguiendo' });
    }
    const commIds = Array.from(followedCommunityIds);
    const userIds = Array.from(followedUserIds);
    if (commIds.length === 0 && userIds.length === 0) {
      return c.json({
        tab,
        period,
        items: [],
        hasMore: false,
        emptyReason: 'Aún no sigues comunidades ni personas. Explora comunidades en Bucaramanga.',
      });
    }
    const subOr: string[] = [];
    if (commIds.length > 0) {
      subOr.push(`p.community_id IN (${commIds.map(() => '?').join(',')})`);
      params.push(...commIds);
    }
    if (userIds.length > 0) {
      // NEVER match anonymous posts of followed users (would leak identity!)
      subOr.push(`(p.identity_mode = 'public' AND p.author_id IN (${userIds.map(() => '?').join(',')}))`);
      params.push(...userIds);
    }
    clauses.push(`(${subOr.join(' OR ')})`);
  }

  // Fetch candidate window
  const candidateLimit = tab === 'top' ? Math.min(120, (offset + limit) * 3) : limit + 1;
  const candidateOffset = tab === 'top' ? 0 : offset;

  const rowsRes = await c.env.DB.prepare(
    `SELECT p.*, u.username AS author_username, u.display_name AS author_display_name,
            u.pseudonym AS author_pseudonym, u.avatar_url AS author_avatar_url,
            c.name AS community_name, c.slug AS community_slug,
            lm.name AS municipality_name, lb.name AS barrio_name, lu.name AS university_name
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     LEFT JOIN communities c ON c.id = p.community_id
     LEFT JOIN locations lm ON lm.id = p.municipality_id
     LEFT JOIN locations lb ON lb.id = p.barrio_id
     LEFT JOIN locations lu ON lu.id = p.university_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY p.created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...params, candidateLimit, candidateOffset)
    .all<RawPostRow>();

  const candidateRows = rowsRes.results ?? [];

  let selectedRows: RawPostRow[];
  const reasonByPostId = new Map<string, string>();
  let hasMore = false;

  if (tab === 'top') {
    const postIds = candidateRows.map((r) => r.id);
    const tagsByPost = new Map<string, string[]>();
    if (postIds.length > 0) {
      const tRes = await c.env.DB.prepare(
        `SELECT pt.post_id, t.slug FROM post_tags pt JOIN tags t ON t.id = pt.tag_id
         WHERE pt.post_id IN (${postIds.map(() => '?').join(',')})`
      )
        .bind(...postIds)
        .all<{ post_id: string; slug: string }>();
      for (const t of tRes.results ?? []) {
        const arr = tagsByPost.get(t.post_id) ?? [];
        arr.push(t.slug);
        tagsByPost.set(t.post_id, arr);
      }
    }

    const scored = scoreAndDiversifyPosts(candidateRows, tagsByPost, {
      municipalityId,
      barrioId,
      universityId,
      interestTags,
      followedUserIds,
      followedCommunityIds,
      allowLocationRecommendations,
    });

    hasMore = scored.length > offset + limit;
    const page = scored.slice(offset, offset + limit);
    selectedRows = page.map((p) => p.row);
    for (const p of page) {
      reasonByPostId.set(p.row.id, p.reason);
    }
  } else {
    hasMore = candidateRows.length > limit;
    selectedRows = candidateRows.slice(0, limit);
  }

  const hydratedPosts = await hydratePostsForViewer(c.env.DB, selectedRows, viewer?.id ?? null);

  // Build feed items with discrete native local ads every 8-12 organic posts (Phase 18)
  const items: Array<Record<string, unknown>> = hydratedPosts.map((post) => ({
    itemType: 'post',
    recommendationReason: reasonByPostId.get(post.id) ?? null,
    post,
  }));

  if (items.length >= 8) {
    const freqRow = await c.env.DB.prepare(
      `SELECT value_json FROM platform_config WHERE key = 'ad_frequency_min_posts'`
    ).first<{ value_json: string }>();
    const adInterval = Math.max(8, Math.min(12, Number(freqRow?.value_json || 9)));

    const adRows = await c.env.DB.prepare(
      `SELECT a.id, a.title, a.body, a.image_url, a.cta_label, a.target_url,
              a.frequency_cap_per_user_day,
              adv.business_name, adv.category AS business_category, adv.logo_url AS business_logo_url
       FROM advertisements a
       JOIN advertisers adv ON adv.id = a.advertiser_id
       WHERE a.status = 'active' AND adv.status = 'approved'
         AND (a.starts_at IS NULL OR a.starts_at <= datetime('now'))
         AND (a.ends_at IS NULL OR a.ends_at >= datetime('now'))
         AND (a.target_municipality_id IS NULL OR a.target_municipality_id = ?)
       ORDER BY CASE WHEN a.target_barrio_id = ? THEN 0 WHEN a.target_university_id = ? THEN 1 ELSE 2 END,
                a.impression_count ASC
       LIMIT 3`
    )
      .bind(municipalityId, barrioId, universityId)
      .all<{
        id: string;
        title: string;
        body: string;
        image_url: string | null;
        cta_label: string;
        target_url: string;
        frequency_cap_per_user_day: number;
        business_name: string;
        business_category: string;
        business_logo_url: string | null;
      }>();

    const userHash = await sha256Hex(`${c.env.ANALYTICS_SALT || 'rumora_ad'}:${viewer?.id ?? c.get('ipHash')}`);
    const eligibleAds = [];
    for (const ad of adRows.results ?? []) {
      const seenToday = await c.env.DB.prepare(
        `SELECT COUNT(*) AS cnt FROM ad_events
         WHERE ad_id = ? AND user_hash = ? AND event_type = 'impression' AND created_at >= datetime('now', '-1 day')`
      )
        .bind(ad.id, userHash)
        .first<{ cnt: number }>();
      if ((seenToday?.cnt ?? 0) < ad.frequency_cap_per_user_day) {
        eligibleAds.push(ad);
      }
    }

    if (eligibleAds.length > 0) {
      let adIdx = 0;
      for (let pos = adInterval; pos < items.length && adIdx < eligibleAds.length; pos += adInterval + 1) {
        const ad = eligibleAds[adIdx++]!;
        items.splice(pos, 0, {
          itemType: 'ad',
          ad: {
            id: ad.id,
            isSponsored: true,
            label: 'Publicidad local',
            title: ad.title,
            body: ad.body,
            imageUrl: ad.image_url,
            ctaLabel: ad.cta_label,
            targetUrl: ad.target_url,
            advertiser: {
              businessName: ad.business_name,
              category: ad.business_category,
              logoUrl: ad.business_logo_url,
            },
          },
        });
      }
    }
  }

  return c.json({
    tab,
    period,
    locationContext: { municipalityId, barrioId, universityId },
    items,
    hasMore,
  });
});
