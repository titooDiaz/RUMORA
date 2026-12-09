import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../../types';
import { badRequest, forbidden, notFound } from '../../shared/errors';
import { generateId, sha256Hex } from '../../shared/crypto';
import { requireAdminRole, requireAuth } from '../../middleware/auth';
import { rateLimit } from '../../middleware/rateLimit';
import { writeAuditLog } from '../../shared/audit';

const createAdvertiserSchema = z.object({
  businessName: z.string().min(2).max(100),
  category: z.enum(['restaurant', 'cafe', 'bar', 'gym', 'store', 'commerce', 'events', 'other']),
  description: z.string().max(400).default(''),
  logoUrl: z.string().url().max(500).nullable().optional(),
  contactEmail: z.string().email().nullable().optional(),
  contactPhone: z.string().max(30).nullable().optional(),
  websiteUrl: z.string().url().max(500).nullable().optional(),
  municipalityId: z.string().nullable().optional(),
  barrioId: z.string().nullable().optional(),
});

const createAdSchema = z.object({
  advertiserId: z.string().min(1),
  title: z.string().min(4).max(90),
  body: z.string().min(8).max(280),
  imageUrl: z.string().url().max(500).nullable().optional(),
  ctaLabel: z.string().min(2).max(30).default('Ver más'),
  targetUrl: z.string().url().max(500),
  targetMunicipalityId: z.string().nullable().optional(),
  targetBarrioId: z.string().nullable().optional(),
  targetUniversityId: z.string().nullable().optional(),
  targetTags: z.array(z.string().max(30)).max(8).default([]),
  frequencyCapPerUserDay: z.number().int().min(1).max(6).default(3),
  startsAt: z.string().nullable().optional(),
  endsAt: z.string().nullable().optional(),
});

export const advertisingRoutes = new Hono<AppBindings>();

// POST /api/v1/ads/advertisers (Create local business profile)
advertisingRoutes.post('/advertisers', requireAuth, async (c) => {
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createAdvertiserSchema.safeParse(body);
  if (!parsed.success) throw badRequest('Datos de anunciante inválidos', parsed.error.flatten());

  const d = parsed.data;
  const id = generateId('adv');
  await c.env.DB.prepare(
    `INSERT INTO advertisers
       (id, owner_user_id, business_name, category, description, logo_url, contact_email, contact_phone, website_url, municipality_id, barrio_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      user.id,
      d.businessName.trim(),
      d.category,
      d.description.trim(),
      d.logoUrl ?? null,
      d.contactEmail ?? null,
      d.contactPhone ?? null,
      d.websiteUrl ?? null,
      d.municipalityId ?? 'loc_bucaramanga',
      d.barrioId ?? null
    )
    .run();

  const created = await c.env.DB.prepare(`SELECT * FROM advertisers WHERE id = ?`).bind(id).first();
  return c.json({ advertiser: created }, 201);
});

// GET /api/v1/ads/advertisers/mine
advertisingRoutes.get('/advertisers/mine', requireAuth, async (c) => {
  const user = c.get('user')!;
  const res = await c.env.DB.prepare(
    `SELECT * FROM advertisers WHERE owner_user_id = ? ORDER BY created_at DESC`
  )
    .bind(user.id)
    .all();
  return c.json({ advertisers: res.results ?? [] });
});

// POST /api/v1/ads/advertisers/:id/review (Admin approve/reject advertiser)
advertisingRoutes.post(
  '/advertisers/:id/review',
  requireAuth,
  requireAdminRole(['ads_admin']),
  async (c) => {
    const id = c.req.param('id');
    const admin = c.get('user')!;
    const body = await c.req.json().catch(() => null);
    const parsed = z.object({ status: z.enum(['approved', 'rejected', 'suspended']) }).safeParse(body);
    if (!parsed.success) throw badRequest('Estado inválido');

    await c.env.DB.prepare(
      `UPDATE advertisers SET status = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(parsed.data.status, id)
      .run();

    await writeAuditLog(c.env.DB, {
      actorId: admin.id,
      action: `advertiser_${parsed.data.status}`,
      targetType: 'advertiser',
      targetId: id,
      ipHash: c.get('ipHash'),
    });

    return c.json({ id, status: parsed.data.status });
  }
);

// POST /api/v1/ads/campaigns (Create ad campaign)
advertisingRoutes.post('/campaigns', requireAuth, async (c) => {
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createAdSchema.safeParse(body);
  if (!parsed.success) throw badRequest('Datos de anuncio inválidos', parsed.error.flatten());

  const d = parsed.data;
  const adv = await c.env.DB.prepare(`SELECT owner_user_id, status FROM advertisers WHERE id = ?`)
    .bind(d.advertiserId)
    .first<{ owner_user_id: string; status: string }>();
  if (!adv) throw notFound('Anunciante no encontrado');
  const isAdmin = user.adminRoles.includes('super_admin') || user.adminRoles.includes('ads_admin');
  if (adv.owner_user_id !== user.id && !isAdmin) {
    throw forbidden('No eres propietario de este perfil comercial');
  }

  const adId = generateId('ad');
  await c.env.DB.prepare(
    `INSERT INTO advertisements
       (id, advertiser_id, title, body, image_url, cta_label, target_url,
        target_municipality_id, target_barrio_id, target_university_id, target_tags_json,
        frequency_cap_per_user_day, status, starts_at, ends_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  )
    .bind(
      adId,
      d.advertiserId,
      d.title.trim(),
      d.body.trim(),
      d.imageUrl ?? null,
      d.ctaLabel.trim(),
      d.targetUrl,
      d.targetMunicipalityId ?? 'loc_bucaramanga',
      d.targetBarrioId ?? null,
      d.targetUniversityId ?? null,
      JSON.stringify(d.targetTags),
      d.frequencyCapPerUserDay,
      d.startsAt ?? null,
      d.endsAt ?? null
    )
    .run();

  const created = await c.env.DB.prepare(`SELECT * FROM advertisements WHERE id = ?`).bind(adId).first();
  return c.json({ campaign: created }, 201);
});

// GET /api/v1/ads/campaigns (Owner sees own campaigns; ads_admin sees all)
advertisingRoutes.get('/campaigns', requireAuth, async (c) => {
  const user = c.get('user')!;
  const isAdmin = user.adminRoles.includes('super_admin') || user.adminRoles.includes('ads_admin');

  const query = isAdmin
    ? `SELECT a.*, adv.business_name, adv.category AS business_category
       FROM advertisements a JOIN advertisers adv ON adv.id = a.advertiser_id
       ORDER BY a.created_at DESC LIMIT 100`
    : `SELECT a.*, adv.business_name, adv.category AS business_category
       FROM advertisements a JOIN advertisers adv ON adv.id = a.advertiser_id
       WHERE adv.owner_user_id = ?
       ORDER BY a.created_at DESC LIMIT 100`;

  const res = isAdmin
    ? await c.env.DB.prepare(query).all<Record<string, unknown>>()
    : await c.env.DB.prepare(query).bind(user.id).all<Record<string, unknown>>();

  return c.json({
    campaigns: (res.results ?? []).map((ad) => {
      const imp = Number(ad.impression_count || 0);
      const clk = Number(ad.click_count || 0);
      return {
        ...ad,
        ctrPercent: imp > 0 ? Number(((clk / imp) * 100).toFixed(2)) : 0,
      };
    }),
  });
});

// PATCH /api/v1/ads/campaigns/:id/status (Admin approve/reject/activate/pause; owner can pause/resume approved ads)
advertisingRoutes.patch('/campaigns/:id/status', requireAuth, async (c) => {
  const adId = c.req.param('id');
  const user = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      status: z.enum(['approved', 'active', 'paused', 'rejected', 'ended']),
      rejectionReason: z.string().max(300).optional(),
    })
    .safeParse(body);
  if (!parsed.success) throw badRequest('Estado inválido');

  const row = await c.env.DB.prepare(
    `SELECT a.status, adv.owner_user_id FROM advertisements a JOIN advertisers adv ON adv.id = a.advertiser_id WHERE a.id = ?`
  )
    .bind(adId)
    .first<{ status: string; owner_user_id: string }>();
  if (!row) throw notFound('Campaña no encontrada');

  const isAdmin = user.adminRoles.includes('super_admin') || user.adminRoles.includes('ads_admin');
  if (!isAdmin) {
    if (row.owner_user_id !== user.id) throw forbidden();
    if (!['paused', 'active'].includes(parsed.data.status) || !['approved', 'active', 'paused'].includes(row.status)) {
      throw forbidden('Solo administradores pueden aprobar o rechazar campañas');
    }
  }

  await c.env.DB.prepare(
    `UPDATE advertisements SET status = ?, rejection_reason = ?, updated_at = datetime('now') WHERE id = ?`
  )
    .bind(parsed.data.status, parsed.data.rejectionReason ?? null, adId)
    .run();

  await writeAuditLog(c.env.DB, {
    actorId: user.id,
    action: `ad_campaign_${parsed.data.status}`,
    targetType: 'advertisement',
    targetId: adId,
    ipHash: c.get('ipHash'),
  });

  return c.json({ id: adId, status: parsed.data.status });
});

// POST /api/v1/ads/campaigns/:id/events (Track impression or click — aggregated only, zero PII to advertisers)
advertisingRoutes.post(
  '/campaigns/:id/events',
  rateLimit({ keyPrefix: 'ad_event', maxRequests: 60, windowMs: 60_000 }),
  async (c) => {
    const adId = c.req.param('id');
    const viewer = c.get('user');
    const body = await c.req.json().catch(() => null);
    const parsed = z
      .object({
        eventType: z.enum(['impression', 'click']),
        approxLocationId: z.string().nullable().optional(),
      })
      .safeParse(body);
    if (!parsed.success) throw badRequest('Tipo de evento inválido');

    const ad = await c.env.DB.prepare(`SELECT id FROM advertisements WHERE id = ? AND status = 'active'`)
      .bind(adId)
      .first();
    if (!ad) throw notFound('Anuncio no activo');

    const userHash = await sha256Hex(`${c.env.ANALYTICS_SALT || 'rumora_ad'}:${viewer?.id ?? c.get('ipHash')}`);

    // Deduplicate identical event within 2 minutes to prevent inflated stats
    const recent = await c.env.DB.prepare(
      `SELECT id FROM ad_events
       WHERE ad_id = ? AND user_hash = ? AND event_type = ? AND created_at >= datetime('now', '-2 minutes')`
    )
      .bind(adId, userHash, parsed.data.eventType)
      .first();
    if (recent) return c.json({ recorded: false, deduplicated: true });

    await c.env.DB.prepare(
      `INSERT INTO ad_events (id, ad_id, user_hash, event_type, approx_location_id)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(generateId('adev'), adId, userHash, parsed.data.eventType, parsed.data.approxLocationId ?? null)
      .run();

    const col = parsed.data.eventType === 'impression' ? 'impression_count' : 'click_count';
    await c.env.DB.prepare(`UPDATE advertisements SET ${col} = ${col} + 1 WHERE id = ?`)
      .bind(adId)
      .run();

    return c.json({ recorded: true });
  }
);
