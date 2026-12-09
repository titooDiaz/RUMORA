import { Hono } from 'hono';
import type { AppBindings } from '../../types';

export const mapRoutes = new Hono<AppBindings>();

/**
 * GET /api/v1/map/activity?municipalityId=...&hours=168
 * Returns ONLY aggregated sector/barrio/university activity bubbles & public communities.
 * Enforces k-anonymity (default k >= 3 unique authors) so low-volume zones never reveal individual identities.
 * NEVER exposes individual user coordinates.
 */
mapRoutes.get('/activity', async (c) => {
  const municipalityId = c.req.query('municipalityId') || null;
  const hours = Math.min(720, Math.max(6, Number(c.req.query('hours') || 168)));

  const cfg = await c.env.DB.prepare(
    `SELECT value_json FROM platform_config WHERE key = 'map_k_anonymity_min_authors'`
  ).first<{ value_json: string }>();
  const minUniqueAuthors = Math.max(3, Number(cfg?.value_json || 3));

  const timeClause = `datetime('now', '-${hours} hours')`;

  // Aggregated barrio/sector activity
  const zoneParams: unknown[] = [];
  const munFilter = municipalityId ? `AND l.parent_id = ?` : '';
  if (municipalityId) zoneParams.push(municipalityId);

  const zonesRes = await c.env.DB.prepare(
    `SELECT l.id, l.type, l.name, l.slug, l.approx_lat, l.approx_lng,
            COUNT(p.id) AS post_count,
            COUNT(DISTINCT p.author_id) AS unique_authors,
            SUM(p.reaction_count + p.comment_count) AS total_interactions
     FROM locations l
     LEFT JOIN posts p
       ON (p.barrio_id = l.id OR p.university_id = l.id)
       AND p.deleted_at IS NULL
       AND p.moderation_status = 'active'
       AND p.created_at >= ${timeClause}
       AND (p.community_id IS NULL OR EXISTS (SELECT 1 FROM communities cm WHERE cm.id = p.community_id AND cm.visibility = 'public'))
     WHERE l.is_active = 1
       AND l.type IN ('barrio', 'sector', 'university')
       AND l.approx_lat IS NOT NULL
       ${munFilter}
     GROUP BY l.id
     ORDER BY post_count DESC, l.name ASC`
  )
    .bind(...zoneParams)
    .all<{
      id: string;
      type: string;
      name: string;
      slug: string;
      approx_lat: number;
      approx_lng: number;
      post_count: number;
      unique_authors: number;
      total_interactions: number | null;
    }>();

  // Apply k-anonymity privacy threshold: suppress exact activity counts when unique_authors < k
  const zones = (zonesRes.results ?? []).map((z) => {
    const meetsPrivacyThreshold = z.unique_authors >= minUniqueAuthors;
    return {
      locationId: z.id,
      type: z.type,
      name: z.name,
      slug: z.slug,
      approxLat: z.approx_lat,
      approxLng: z.approx_lng,
      hasVisibleActivity: meetsPrivacyThreshold,
      postCount: meetsPrivacyThreshold ? z.post_count : 0,
      interactionVolume: meetsPrivacyThreshold ? (z.total_interactions ?? 0) : 0,
      privacySuppressed: z.post_count > 0 && !meetsPrivacyThreshold,
    };
  });

  // Public communities with approximate location
  const commRes = await c.env.DB.prepare(
    `SELECT c.id, c.slug, c.name, c.category, c.member_count, c.post_count,
            COALESCE(lb.approx_lat, lu.approx_lat, lm.approx_lat) AS approx_lat,
            COALESCE(lb.approx_lng, lu.approx_lng, lm.approx_lng) AS approx_lng,
            COALESCE(lb.name, lu.name, lm.name) AS location_name
     FROM communities c
     LEFT JOIN locations lb ON lb.id = c.barrio_id
     LEFT JOIN locations lu ON lu.id = c.university_id
     LEFT JOIN locations lm ON lm.id = c.municipality_id
     WHERE c.deleted_at IS NULL AND c.visibility = 'public'
       ${municipalityId ? 'AND c.municipality_id = ?' : ''}
     ORDER BY c.member_count DESC
     LIMIT 30`
  )
    .bind(...(municipalityId ? [municipalityId] : []))
    .all();

  c.header('Cache-Control', 'public, max-age=120');
  return c.json({
    privacyPolicy: {
      kAnonymityMinAuthors: minUniqueAuthors,
      storesExactUserGps: false,
      attribution: '© OpenStreetMap contributors • OpenFreeMap / MapLibre',
    },
    zones,
    communities: commRes.results ?? [],
  });
});
