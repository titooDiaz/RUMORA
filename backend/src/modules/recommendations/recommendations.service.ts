import type { RawPostRow } from '../posts/posts.routes';

export interface RecommendationContext {
  municipalityId: string | null;
  barrioId: string | null;
  universityId: string | null;
  interestTags: Set<string>;
  followedUserIds: Set<string>;
  followedCommunityIds: Set<string>;
  allowLocationRecommendations: boolean;
  nowMs?: number;
}

export interface ScoredPost {
  row: RawPostRow;
  score: number;
  geoScore: number;
  topicScore: number;
  popularityScore: number;
  recencyFactor: number;
  reason: string;
}

/**
 * Deterministic, measurable, balanced ranking & geo-recommendation engine (Phase 12 & ADR-003).
 * Never lets solely new posts, solely old posts, or giant accounts/communities monopolize the feed.
 */
export function scoreAndDiversifyPosts(
  rows: RawPostRow[],
  tagsByPost: Map<string, string[]>,
  ctx: RecommendationContext
): ScoredPost[] {
  const nowMs = ctx.nowMs ?? Date.now();

  const preliminary: ScoredPost[] = rows.map((row) => {
    const createdMs = new Date(row.created_at.includes('T') ? row.created_at : `${row.created_at.replace(' ', 'T')}Z`).getTime();
    const ageHours = Math.max(0, (nowMs - (Number.isNaN(createdMs) ? nowMs : createdMs)) / 3_600_000);

    // 1. Recency decay (gentle enough that quality posts remain relevant, fast enough that fresh conversations surface)
    const recencyFactor = 1 / Math.pow(1 + ageHours / 18, 1.25);

    // 2. Balanced popularity (log-scaled unique interactors prevents giant account/bot manipulation)
    const weightedEngagement =
      Math.max(0, row.upvote_count) +
      row.comment_count * 1.5 +
      row.unique_interactor_count * 0.8;
    const popularityScore = Math.log1p(weightedEngagement) / Math.log(50); // normalized ~0..1.5

    // 3. Geographic relevance (approximate location only, works 100% without GPS!)
    let geoScore = 0.15; // metropolitan fallback
    let geoReason: string | null = null;

    if (ctx.allowLocationRecommendations) {
      if (ctx.barrioId && row.barrio_id === ctx.barrioId) {
        geoScore = 1.0;
        geoReason = row.barrio_name ? `Popular en ${row.barrio_name}` : 'Popular en tu sector';
      } else if (ctx.universityId && row.university_id === ctx.universityId) {
        geoScore = 0.95;
        geoReason = row.university_name ? `Relacionado con ${row.university_name}` : 'Relacionado con tu universidad';
      } else if (ctx.municipalityId && row.municipality_id === ctx.municipalityId) {
        geoScore = 0.65;
        geoReason = row.municipality_name ? `Conversación en ${row.municipality_name}` : 'Cerca de tu municipio';
      }
    }

    // 4. Community & User follow affinity
    let followScore = 0;
    let followReason: string | null = null;
    if (row.community_id && ctx.followedCommunityIds.has(row.community_id)) {
      followScore += 0.85;
      followReason = row.community_name ? `De ${row.community_name} (comunidad que sigues)` : 'De una comunidad que sigues';
    }
    if (row.identity_mode === 'public' && ctx.followedUserIds.has(row.author_id)) {
      followScore += 0.7;
      if (!followReason) followReason = 'De alguien que sigues';
    }

    // 5. Thematic interest match
    const postTags = tagsByPost.get(row.id) ?? [];
    let topicMatches = 0;
    let matchedTag: string | null = null;
    for (const t of postTags) {
      if (ctx.interestTags.has(t.toLowerCase())) {
        topicMatches++;
        if (!matchedTag) matchedTag = t;
      }
    }
    const topicScore = Math.min(1, topicMatches * 0.5);
    const topicReason = matchedTag ? `Sobre #${matchedTag}, un tema que te interesa` : null;

    // Combined balanced score
    const score =
      (0.32 * geoScore +
        0.24 * followScore +
        0.16 * topicScore +
        0.28 * popularityScore) *
        (0.35 + 0.65 * recencyFactor) +
      0.12 * recencyFactor;

    // Pick clearest human explanation for why the user sees this post
    const reason =
      followReason ||
      geoReason ||
      topicReason ||
      (popularityScore > 0.55 ? 'Tendencia en el área metropolitana' : 'Actividad reciente en RUMORA');

    return {
      row,
      score,
      geoScore,
      topicScore,
      popularityScore,
      recencyFactor,
      reason,
    };
  });

  // Sort by base score descending
  preliminary.sort((a, b) => b.score - a.score);

  // 6. Diversity pass: penalize repeated authors or repeated communities in the same feed window
  const authorSeen = new Map<string, number>();
  const communitySeen = new Map<string, number>();
  const diversified = preliminary.map((item) => {
    const aKey = item.row.author_id;
    const aCount = authorSeen.get(aKey) ?? 0;
    authorSeen.set(aKey, aCount + 1);

    let penalty = aCount >= 2 ? 0.18 * (aCount - 1) : 0;

    if (item.row.community_id) {
      const cCount = communitySeen.get(item.row.community_id) ?? 0;
      communitySeen.set(item.row.community_id, cCount + 1);
      if (cCount >= 3) penalty += 0.12 * (cCount - 2);
    }

    return { ...item, score: Math.max(0, item.score - penalty) };
  });

  diversified.sort((a, b) => b.score - a.score);
  return diversified;
}
