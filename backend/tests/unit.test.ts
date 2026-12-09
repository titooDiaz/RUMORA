import { describe, expect, it } from 'vitest';
import { assessContentRisk } from '../src/shared/riskAnalyzer';
import { detectImageMimeFromBytes, stripJpegExif, validateAndSanitizeImage } from '../src/shared/media';
import { scoreAndDiversifyPosts } from '../src/modules/recommendations/recommendations.service';
import type { RawPostRow } from '../src/modules/posts/posts.routes';

describe('Unit: Context-Aware Harm Risk Analyzer (Section 4.8)', () => {
  it('allows colloquial Colombian humor, criticism, confessions, and gossip', () => {
    const allowedSamples = [
      'Mano qué trancón tan bravo en la 27 hoy, Bucaramanga está imposible jajaja',
      'Confesión UIS: todavía no entiendo cálculo 3 y el parcial es mañana',
      'Opinión impopular: el café de Cabecera está sobrevalorado pero el ambiente es chimba',
      'Chisme sano: alguien sabe por qué cerraron la cafetería del parque San Pío?',
    ];
    for (const sample of allowedSamples) {
      const res = assessContentRisk(sample);
      expect(res.action).toBe('allow');
      expect(res.flags).toHaveLength(0);
    }
  });

  it('blocks explicit death threats, extortion, and non-consensual intimate content', () => {
    expect(assessContentRisk('Te voy a matar apenas salgas de clase').action).toBe('block');
    expect(assessContentRisk('Si no pagas 500mil hoy publico tus fotos').action).toBe('block');
    expect(assessContentRisk('Vendo pack de mi ex sin permiso').action).toBe('block');
  });

  it('flags doxxing / personal data exposure for human review', () => {
    const phoneLeak = assessContentRisk('Escriban al celular 315 444 9876 para molestarlo');
    expect(phoneLeak.action).toBe('needs_review');
    expect(phoneLeak.flags).toContain('personal_phone_exposure');

    const cedulaLeak = assessContentRisk('Su cédula 1098765432 por si lo buscan');
    expect(cedulaLeak.action).toBe('needs_review');
    expect(cedulaLeak.flags).toContain('id_document_exposure');
  });
});

describe('Unit: Media Magic-Byte Validation & EXIF Stripping', () => {
  it('rejects disguised executable/text payloads', () => {
    const fakePng = new Uint8Array(new TextEncoder().encode('#!/bin/sh\nrm -rf /')).buffer;
    expect(() => validateAndSanitizeImage(fakePng)).toThrow();
  });

  it('validates JPEG magic bytes and strips APP1 EXIF metadata segment', () => {
    // Minimal JPEG with SOI + APP1 (EXIF payload) + EOI
    const exifPayload = new TextEncoder().encode('Exif\0\0GPS_SECRET');
    const app1Len = exifPayload.length + 2;
    const jpeg = new Uint8Array(2 + 2 + app1Len + 2);
    jpeg[0] = 0xff;
    jpeg[1] = 0xd8; // SOI
    jpeg[2] = 0xff;
    jpeg[3] = 0xe1; // APP1 EXIF marker
    jpeg[4] = (app1Len >> 8) & 0xff;
    jpeg[5] = app1Len & 0xff;
    jpeg.set(exifPayload, 6);
    jpeg[jpeg.length - 2] = 0xff;
    jpeg[jpeg.length - 1] = 0xd9; // EOI

    expect(detectImageMimeFromBytes(jpeg)).toBe('image/jpeg');
    const stripped = stripJpegExif(jpeg);
    const decoded = new TextDecoder().decode(stripped);
    expect(decoded).not.toContain('GPS_SECRET');
    expect(stripped[0]).toBe(0xff);
    expect(stripped[1]).toBe(0xd8);
    expect(stripped[stripped.length - 2]).toBe(0xff);
    expect(stripped[stripped.length - 1]).toBe(0xd9);
  });
});

describe('Unit: Balanced Geo-Recommendation Engine (Phase 12)', () => {
  const nowIso = new Date().toISOString();
  const baseRow = (overrides: Partial<RawPostRow>): RawPostRow => ({
    id: 'pst_1',
    author_id: 'usr_1',
    identity_mode: 'public',
    anonymous_alias: null,
    post_type: 'opinion',
    title: 'Test',
    content: 'Contenido local',
    community_id: null,
    municipality_id: 'loc_bucaramanga',
    barrio_id: 'loc_bga_cabecera',
    university_id: null,
    reaction_count: 5,
    upvote_count: 5,
    comment_count: 2,
    unique_interactor_count: 5,
    moderation_status: 'active',
    event_at: null,
    edited_at: null,
    created_at: nowIso,
    barrio_name: 'Cabecera del Llano',
    municipality_name: 'Bucaramanga',
    university_name: null,
    ...overrides,
  });

  it('changes ranking when user approximate barrio/university changes and explains why', () => {
    const cabeceraPost = baseRow({
      id: 'pst_cab',
      barrio_id: 'loc_bga_cabecera',
      barrio_name: 'Cabecera del Llano',
      university_id: null,
    });
    const uisPost = baseRow({
      id: 'pst_uis',
      author_id: 'usr_2',
      barrio_id: 'loc_bga_la_universidad',
      barrio_name: 'La Universidad',
      university_id: 'loc_uni_uis',
      university_name: 'Universidad Industrial de Santander (UIS)',
    });

    const forCabeceraUser = scoreAndDiversifyPosts([cabeceraPost, uisPost], new Map(), {
      municipalityId: 'loc_bucaramanga',
      barrioId: 'loc_bga_cabecera',
      universityId: null,
      interestTags: new Set(),
      followedUserIds: new Set(),
      followedCommunityIds: new Set(),
      allowLocationRecommendations: true,
    });
    expect(forCabeceraUser[0]!.row.id).toBe('pst_cab');
    expect(forCabeceraUser[0]!.reason).toContain('Cabecera del Llano');

    const forUisUser = scoreAndDiversifyPosts([cabeceraPost, uisPost], new Map(), {
      municipalityId: 'loc_bucaramanga',
      barrioId: null,
      universityId: 'loc_uni_uis',
      interestTags: new Set(),
      followedUserIds: new Set(),
      followedCommunityIds: new Set(),
      allowLocationRecommendations: true,
    });
    expect(forUisUser[0]!.row.id).toBe('pst_uis');
    expect(forUisUser[0]!.reason).toContain('UIS');
  });

  it('applies diversity penalty so one hyper-active author does not monopolize top slots', () => {
    const posts = [
      baseRow({ id: 'a1', author_id: 'spammer', upvote_count: 20 }),
      baseRow({ id: 'a2', author_id: 'spammer', upvote_count: 19 }),
      baseRow({ id: 'a3', author_id: 'spammer', upvote_count: 18 }),
      baseRow({ id: 'a4', author_id: 'spammer', upvote_count: 17 }),
      baseRow({ id: 'b1', author_id: 'other_user', upvote_count: 10 }),
    ];
    const ranked = scoreAndDiversifyPosts(posts, new Map(), {
      municipalityId: 'loc_bucaramanga',
      barrioId: 'loc_bga_cabecera',
      universityId: null,
      interestTags: new Set(),
      followedUserIds: new Set(),
      followedCommunityIds: new Set(),
      allowLocationRecommendations: true,
    });
    // 'other_user' should overtake the 3rd/4th consecutive post from 'spammer'
    const otherIndex = ranked.findIndex((r) => r.row.id === 'b1');
    expect(otherIndex).toBeLessThan(3);
  });
});
