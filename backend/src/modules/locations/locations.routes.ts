import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../../types';
import { badRequest } from '../../shared/errors';

const approximateSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const locationsRoutes = new Hono<AppBindings>();

// GET /api/v1/locations?type=municipality|barrio|sector|university&parentId=...
locationsRoutes.get('/', async (c) => {
  const type = c.req.query('type');
  const parentId = c.req.query('parentId');
  const q = (c.req.query('q') || '').trim();

  const clauses = ['is_active = 1'];
  const params: unknown[] = [];

  if (type) {
    const types = type.split(',').map((t) => t.trim());
    clauses.push(`type IN (${types.map(() => '?').join(',')})`);
    params.push(...types);
  }
  if (parentId) {
    clauses.push('parent_id = ?');
    params.push(parentId);
  }
  if (q) {
    clauses.push('name LIKE ?');
    params.push(`%${q}%`);
  }

  const res = await c.env.DB.prepare(
    `SELECT id, parent_id, type, name, slug, approx_lat, approx_lng
     FROM locations
     WHERE ${clauses.join(' AND ')}
     ORDER BY type ASC, name ASC`
  )
    .bind(...params)
    .all();

  c.header('Cache-Control', 'public, max-age=300');
  return c.json({ locations: res.results ?? [] });
});

// POST /api/v1/locations/approximate
// Maps optional one-time GPS coordinates to the nearest barrio/sector + municipality
// WITHOUT storing exact user coordinates anywhere.
locationsRoutes.post('/approximate', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = approximateSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest('Coordenadas inválidas', parsed.error.flatten());
  }

  const { lat, lng } = parsed.data;
  const candidates = await c.env.DB.prepare(
    `SELECT id, parent_id, type, name, slug, approx_lat, approx_lng
     FROM locations
     WHERE is_active = 1 AND type IN ('barrio', 'sector', 'municipality') AND approx_lat IS NOT NULL`
  ).all<{
    id: string;
    parent_id: string | null;
    type: string;
    name: string;
    slug: string;
    approx_lat: number;
    approx_lng: number;
  }>();

  let bestBarrio: (typeof candidates.results)[number] | null = null;
  let bestBarrioDist = Infinity;
  let bestMunicipality: (typeof candidates.results)[number] | null = null;
  let bestMunDist = Infinity;

  for (const loc of candidates.results ?? []) {
    const d = haversineKm(lat, lng, loc.approx_lat, loc.approx_lng);
    if ((loc.type === 'barrio' || loc.type === 'sector') && d < bestBarrioDist) {
      bestBarrioDist = d;
      bestBarrio = loc;
    }
    if (loc.type === 'municipality' && d < bestMunDist) {
      bestMunDist = d;
      bestMunicipality = loc;
    }
  }

  // If user is > 25 km away from any seeded area, return manual selection suggestion
  if (bestMunDist > 25) {
    return c.json({
      matched: false,
      message: 'No detectamos un barrio cercano registrado. Puedes seleccionar tu ubicación manualmente.',
      municipality: null,
      barrio: null,
      storedCoordinates: false,
    });
  }

  // Resolve parent municipality of matched barrio if available
  let municipality = bestMunicipality;
  if (bestBarrio && bestBarrioDist <= 6 && bestBarrio.parent_id) {
    const parent = (candidates.results ?? []).find((l) => l.id === bestBarrio!.parent_id);
    if (parent) municipality = parent;
  }

  return c.json({
    matched: true,
    municipality,
    barrio: bestBarrioDist <= 6 ? bestBarrio : null,
    storedCoordinates: false,
  });
});
