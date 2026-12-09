import { Hono } from 'hono';
import type { AppBindings } from '../../types';

export const trendsRoutes = new Hono<AppBindings>();

/**
 * GET /api/v1/trends?scope=general|municipality|sector|university&locationId=...
 * Computes real recent trends using unique authors/interactors + growth velocity (last 6h vs 48h)
 * to resist spam/self-interaction manipulation and automatically expire stale topics.
 */
trendsRoutes.get('/', async (c) => {
  const scope = (c.req.query('scope') || 'general').toLowerCase();
  const locationId = c.req.query('locationId') || null;
  const limit = Math.min(20, Math.max(1, Number(c.req.query('limit') || 10)));

  const locClauses: string[] = [
    `p.deleted_at IS NULL`,
    `p.moderation_status = 'active'`,
    `p.created_at >= datetime('now', '-72 hours')`,
    `(p.community_id IS NULL OR EXISTS (SELECT 1 FROM communities c WHERE c.id = p.community_id AND c.visibility = 'public' AND c.deleted_at IS NULL))`,
  ];
  const params: unknown[] = [];

  if (scope === 'municipality' && locationId) {
    locClauses.push('p.municipality_id = ?');
    params.push(locationId);
  } else if (scope === 'sector' && locationId) {
    locClauses.push('p.barrio_id = ?');
    params.push(locationId);
  } else if (scope === 'university' && locationId) {
    locClauses.push('p.university_id = ?');
    params.push(locationId);
  }

  // 1. Trending tags weighted by unique authors & recent velocity (anti-manipulation)
  const tagTrends = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.slug,
            COUNT(DISTINCT p.id) AS post_count,
            COUNT(DISTINCT p.author_id) AS unique_authors,
            SUM(CASE WHEN p.created_at >= datetime('now', '-12 hours') THEN 1 ELSE 0 END) AS recent_posts,
            SUM(p.unique_interactor_count + p.comment_count) AS engagement
     FROM post_tags pt
     JOIN tags t ON t.id = pt.tag_id
     JOIN posts p ON p.id = pt.post_id
     WHERE ${locClauses.join(' AND ')}
     GROUP BY t.id
     ORDER BY (COUNT(DISTINCT p.author_id) * 2.5 + SUM(CASE WHEN p.created_at >= datetime('now', '-12 hours') THEN 2.0 ELSE 0.5 END) + LOG(1 + SUM(p.unique_interactor_count + p.comment_count))) DESC
     LIMIT ?`
  )
    .bind(...params, limit)
    .all<{
      id: string;
      name: string;
      slug: string;
      post_count: number;
      unique_authors: number;
      recent_posts: number;
      engagement: number;
    }>();

  // 2. Trending posts (public-visible, recent velocity)
  const hotPosts = await c.env.DB.prepare(
    `SELECT p.id, p.post_type, p.title, substr(p.content, 1, 140) AS excerpt,
            p.reaction_count, p.comment_count, p.unique_interactor_count, p.created_at,
            lm.name AS municipality_name, lb.name AS barrio_name, lu.name AS university_name
     FROM posts p
     LEFT JOIN locations lm ON lm.id = p.municipality_id
     LEFT JOIN locations lb ON lb.id = p.barrio_id
     LEFT JOIN locations lu ON lu.id = p.university_id
     WHERE ${locClauses.join(' AND ')}
     ORDER BY (p.unique_interactor_count * 2 + p.comment_count * 2 + p.reaction_count) DESC, p.created_at DESC
     LIMIT ?`
  )
    .bind(...params, limit)
    .all();

  const formattedTopics = (tagTrends.results ?? []).map((t) => {
    const velocityRatio = t.post_count > 0 ? Number((t.recent_posts / t.post_count).toFixed(2)) : 0;
    return {
      tagId: t.id,
      name: t.name,
      slug: t.slug,
      postCount: t.post_count,
      uniqueAuthors: t.unique_authors,
      recentPosts12h: t.recent_posts,
      velocityRatio,
      trendScore: Number((t.unique_authors * 2.5 + t.recent_posts * 2 + Math.log1p(t.engagement)).toFixed(2)),
    };
  });

  c.header('Cache-Control', 'public, max-age=60');
  return c.json({
    scope,
    locationId,
    windowHours: 72,
    topics: formattedTopics,
    hotPosts: hotPosts.results ?? [],
  });
});
