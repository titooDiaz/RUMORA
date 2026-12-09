import { Hono } from 'hono';
import type { AppBindings } from '../../types';
import { hydratePostsForViewer, type RawPostRow } from '../posts/posts.routes';

export const searchRoutes = new Hono<AppBindings>();

// GET /api/v1/search?q=...&type=all|posts|communities|users|tags|locations
searchRoutes.get('/', async (c) => {
  const q = (c.req.query('q') || '').trim();
  const type = (c.req.query('type') || 'all').toLowerCase();
  const viewer = c.get('user');
  if (q.length < 2) {
    return c.json({ query: q, posts: [], communities: [], users: [], tags: [], locations: [] });
  }

  const pattern = `%${q}%`;
  const result: Record<string, unknown> = { query: q };

  if (type === 'all' || type === 'posts') {
    const postRows = await c.env.DB.prepare(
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
       WHERE p.deleted_at IS NULL AND p.moderation_status = 'active'
         AND (p.title LIKE ? OR p.content LIKE ?)
         AND (p.community_id IS NULL OR c.visibility = 'public' OR (? IS NOT NULL AND EXISTS (SELECT 1 FROM community_members cm WHERE cm.community_id = p.community_id AND cm.user_id = ? AND cm.status = 'active')))
         AND (? IS NULL OR p.author_id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?))
       ORDER BY p.created_at DESC
       LIMIT 15`
    )
      .bind(pattern, pattern, viewer?.id ?? null, viewer?.id ?? null, viewer?.id ?? null, viewer?.id ?? null)
      .all<RawPostRow>();
    result.posts = await hydratePostsForViewer(c.env.DB, postRows.results ?? [], viewer?.id ?? null);
  }

  if (type === 'all' || type === 'communities') {
    const comms = await c.env.DB.prepare(
      `SELECT id, slug, name, description, avatar_url, category, visibility, membership_mode, member_count
       FROM communities
       WHERE deleted_at IS NULL AND (name LIKE ? OR description LIKE ?)
       ORDER BY member_count DESC LIMIT 12`
    )
      .bind(pattern, pattern)
      .all();
    result.communities = comms.results ?? [];
  }

  if (type === 'all' || type === 'users') {
    const users = await c.env.DB.prepare(
      `SELECT id, username, display_name, avatar_url, bio
       FROM users
       WHERE deleted_at IS NULL AND status = 'active' AND profile_visibility != 'private'
         AND (username LIKE ? OR display_name LIKE ?)
         AND (? IS NULL OR id NOT IN (SELECT blocked_id FROM user_blocks WHERE blocker_id = ?))
       ORDER BY username ASC LIMIT 12`
    )
      .bind(pattern, pattern, viewer?.id ?? null, viewer?.id ?? null)
      .all();
    result.users = users.results ?? [];
  }

  if (type === 'all' || type === 'tags') {
    const tags = await c.env.DB.prepare(
      `SELECT id, name, slug, usage_count FROM tags WHERE name LIKE ? OR slug LIKE ? ORDER BY usage_count DESC LIMIT 12`
    )
      .bind(pattern, pattern)
      .all();
    result.tags = tags.results ?? [];
  }

  if (type === 'all' || type === 'locations') {
    const locs = await c.env.DB.prepare(
      `SELECT id, parent_id, type, name, slug FROM locations WHERE is_active = 1 AND name LIKE ? ORDER BY name ASC LIMIT 15`
    )
      .bind(pattern)
      .all();
    result.locations = locs.results ?? [];
  }

  return c.json(result);
});
