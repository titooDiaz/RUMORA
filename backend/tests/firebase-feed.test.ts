import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { createFirestoreContentStore } from '../src/firebase-store';

type Stored = Record<string, unknown>;
type Filter = [string, string, unknown];

class MemoryFirestore {
  private readonly collections = new Map<string, Map<string, Stored>>();

  collection(name: string) {
    let rows = this.collections.get(name);
    if (!rows) {
      rows = new Map();
      this.collections.set(name, rows);
    }

    const makeSnapshot = (id: string, value: Stored) => ({
      id,
      exists: true,
      data: () => ({ ...value }),
      get: (field: string) => value[field],
    });
    const doc = (id: string) => ({
      id,
      async get() {
        const value = rows!.get(id);
        return value ? makeSnapshot(id, value) : {
          id,
          exists: false,
          data: () => undefined,
          get: () => undefined,
        };
      },
      async set(value: Stored) {
        rows!.set(id, { ...value });
      },
    });
    const query = (
      filters: Filter[] = [],
      ordering?: [string, 'asc' | 'desc'],
      limitCount = Number.MAX_SAFE_INTEGER
    ) => ({
      where(field: string, operator: string, value: unknown) {
        return query([...filters, [field, operator, value]], ordering, limitCount);
      },
      orderBy(field: string, direction: 'asc' | 'desc' = 'asc') {
        return query(filters, [field, direction], limitCount);
      },
      limit(count: number) {
        return query(filters, ordering, count);
      },
      async get() {
        let entries = [...rows!.entries()].filter(([, value]) =>
          filters.every(([field, operator, expected]) => {
            if (operator === '==') return value[field] === expected;
            if (operator === '>=') return String(value[field]) >= String(expected);
            return false;
          })
        );
        if (ordering) {
          const [field, direction] = ordering;
          entries = entries.sort(([leftId, left], [rightId, right]) => {
            const comparison = String(left[field] ?? leftId).localeCompare(String(right[field] ?? rightId));
            return direction === 'asc' ? comparison : -comparison;
          });
        }
        const docs = entries.slice(0, limitCount).map(([id, value]) => ({
          ...makeSnapshot(id, value),
          ref: doc(id),
        }));
        return { docs, size: docs.length };
      },
    });

    return {
      doc,
      get: () => query().get(),
      where: (field: string, operator: string, value: unknown) => query().where(field, operator, value),
      orderBy: (field: string, direction: 'asc' | 'desc' = 'asc') => query().orderBy(field, direction),
    };
  }
}

describe('Firebase feed advertising', () => {
  it('injects only approved, in-date, location-matched campaigns under the viewer frequency cap', async () => {
    const firestore = new MemoryFirestore();
    const now = new Date().toISOString();
    const anonymousId = 'stable-anonymous-client-hash';
    const userHash = createHash('sha256')
      .update(`test-salt:${anonymousId}`)
      .digest('hex');
    const postRows = firestore.collection('posts');
    for (let index = 0; index < 12; index++) {
      await postRows.doc(`post-${index}`).set({
        author_id: `author-${index}`,
        author_profile: { username: `author${index}`, displayName: `Author ${index}` },
        identity_mode: 'public',
        post_type: 'chisme',
        content: `Post ${index}`,
        created_at: now,
        moderation_status: 'active',
        upvote_count: 12 - index,
        deleted_at: null,
      });
    }

    const advertisers = firestore.collection('advertisers');
    await advertisers.doc('approved-business').set({
      status: 'approved',
      business_name: 'Local Cafe',
      category: 'cafe',
      logo_url: 'https://example.test/logo.png',
    });
    await advertisers.doc('pending-business').set({
      status: 'pending',
      business_name: 'Pending Business',
    });

    const campaigns = firestore.collection('advertisements');
    await campaigns.doc('eligible-ad').set({
      advertiser_id: 'approved-business',
      status: 'active',
      title: 'Coffee nearby',
      body: 'A local offer for today',
      cta_label: 'Visit',
      target_url: 'https://example.test/offer',
      target_municipality_id: 'city-1',
      target_barrio_id: 'barrio-1',
      target_university_id: null,
      frequency_cap_per_user_day: 3,
      impression_count: 5,
      starts_at: null,
      ends_at: null,
    });
    await campaigns.doc('wrong-location').set({
      advertiser_id: 'approved-business',
      status: 'active',
      target_municipality_id: 'city-2',
      frequency_cap_per_user_day: 3,
      starts_at: null,
      ends_at: null,
    });
    await campaigns.doc('unapproved-advertiser').set({
      advertiser_id: 'pending-business',
      status: 'active',
      target_municipality_id: 'city-1',
      frequency_cap_per_user_day: 3,
      starts_at: null,
      ends_at: null,
    });
    await campaigns.doc('capped-ad').set({
      advertiser_id: 'approved-business',
      status: 'active',
      target_municipality_id: 'city-1',
      frequency_cap_per_user_day: 1,
      starts_at: null,
      ends_at: null,
    });
    await firestore.collection('ad_events').doc('prior-impression').set({
      ad_id: 'capped-ad',
      user_hash: userHash,
      event_type: 'impression',
      created_at: now,
    });

    const store = createFirestoreContentStore(
      firestore as unknown as Firestore,
      {} as never,
      () => 'test-salt'
    );
    const result = await store.getFeed(null, 'new', 'all', 20, 0, {
      municipalityId: 'city-1',
      barrioId: 'barrio-1',
      universityId: null,
      anonymousId,
    });
    const items = result.items as Array<Record<string, unknown>>;
    const ads = items.filter((item) => item.itemType === 'ad');

    expect(ads).toHaveLength(1);
    expect(ads[0]).toMatchObject({
      itemType: 'ad',
      ad: {
        id: 'eligible-ad',
        isSponsored: true,
        advertiser: { businessName: 'Local Cafe', category: 'cafe' },
      },
    });
    expect(result.locationContext).toEqual({
      municipalityId: 'city-1',
      barrioId: 'barrio-1',
      universityId: null,
    });
  });
});
