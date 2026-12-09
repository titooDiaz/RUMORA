import { Hono } from 'hono';
import { z } from 'zod';
import type { AppBindings } from '../../types';
import { badRequest } from '../../shared/errors';
import { generateId } from '../../shared/crypto';
import { requireAdminRole, requireAuth } from '../../middleware/auth';
import { writeAuditLog } from '../../shared/audit';

const createEntrySchema = z.object({
  entryType: z.enum(['income', 'expense']),
  stage: z.enum(['estimated', 'invoiced', 'collected', 'accrued', 'paid']),
  category: z.enum([
    'ad_revenue',
    'sponsorship',
    'infrastructure',
    'services',
    'maintenance',
    'labor_development',
    'reserves',
    'other',
  ]),
  amountCop: z.number().int().min(0),
  description: z.string().min(3).max(300),
  advertiserId: z.string().nullable().optional(),
  referenceMonth: z.string().regex(/^\d{4}-\d{2}$/, 'Formato YYYY-MM'),
});

export const financeRoutes = new Hono<AppBindings>();

financeRoutes.use('*', requireAuth, requireAdminRole(['finance_admin']));

// POST /api/v1/finance/entries
financeRoutes.post('/entries', async (c) => {
  const admin = c.get('user')!;
  const body = await c.req.json().catch(() => null);
  const parsed = createEntrySchema.safeParse(body);
  if (!parsed.success) throw badRequest('Movimiento financiero inválido', parsed.error.flatten());

  const d = parsed.data;
  if (d.entryType === 'income' && !['estimated', 'invoiced', 'collected'].includes(d.stage)) {
    throw badRequest('Los ingresos deben registrarse como estimated, invoiced o collected');
  }
  if (d.entryType === 'expense' && !['estimated', 'accrued', 'paid'].includes(d.stage)) {
    throw badRequest('Los gastos deben registrarse como estimated, accrued o paid');
  }

  const id = generateId('fin');
  await c.env.DB.prepare(
    `INSERT INTO financial_entries
       (id, entry_type, stage, category, amount_cop, description, advertiser_id, reference_month, recorded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      d.entryType,
      d.stage,
      d.category,
      d.amountCop,
      d.description.trim(),
      d.advertiserId ?? null,
      d.referenceMonth,
      admin.id
    )
    .run();

  await writeAuditLog(c.env.DB, {
    actorId: admin.id,
    action: 'finance_entry_created',
    targetType: 'financial_entry',
    targetId: id,
    metadata: { entryType: d.entryType, stage: d.stage, amountCop: d.amountCop, category: d.category },
    ipHash: c.get('ipHash'),
  });

  return c.json({ id, ...d }, 201);
});

// GET /api/v1/finance/entries?month=YYYY-MM
financeRoutes.get('/entries', async (c) => {
  const month = c.req.query('month');
  const res = month
    ? await c.env.DB.prepare(
        `SELECT * FROM financial_entries WHERE reference_month = ? ORDER BY created_at DESC`
      )
        .bind(month)
        .all()
    : await c.env.DB.prepare(`SELECT * FROM financial_entries ORDER BY reference_month DESC, created_at DESC LIMIT 200`).all();

  return c.json({ entries: res.results ?? [] });
});

// GET /api/v1/finance/summary?month=YYYY-MM
// Separates estimated / invoiced / collected income; includes unpaid labor_development in total operating cost;
// NEVER counts impressions or clicks as collected money.
financeRoutes.get('/summary', async (c) => {
  const month = c.req.query('month') || null;
  const whereClause = month ? `WHERE reference_month = ?` : '';
  const bindParams = month ? [month] : [];

  const totalsRes = await c.env.DB.prepare(
    `SELECT entry_type, stage, category, SUM(amount_cop) AS total_cop
     FROM financial_entries
     ${whereClause}
     GROUP BY entry_type, stage, category`
  )
    .bind(...bindParams)
    .all<{ entry_type: string; stage: string; category: string; total_cop: number }>();

  let incomeEstimatedCop = 0;
  let incomeInvoicedCop = 0;
  let incomeCollectedCop = 0;
  let expenseCashCop = 0;
  let expenseLaborDevCop = 0;
  let expenseTotalCop = 0;
  const byCategory: Record<string, number> = {};

  for (const row of totalsRes.results ?? []) {
    const val = Number(row.total_cop || 0);
    byCategory[`${row.entry_type}:${row.category}`] =
      (byCategory[`${row.entry_type}:${row.category}`] ?? 0) + val;

    if (row.entry_type === 'income') {
      if (row.stage === 'estimated') incomeEstimatedCop += val;
      if (row.stage === 'invoiced') incomeInvoicedCop += val;
      if (row.stage === 'collected') incomeCollectedCop += val;
    } else {
      expenseTotalCop += val;
      if (row.category === 'labor_development') {
        expenseLaborDevCop += val;
      }
      if (row.stage === 'paid') {
        expenseCashCop += val;
      }
    }
  }

  // Active users (MAU) for ARPU calculation
  const mauRow = await c.env.DB.prepare(
    `SELECT COUNT(DISTINCT actor_hash) AS mau FROM analytics_events WHERE created_at >= datetime('now', '-30 days')`
  ).first<{ mau: number }>();
  const mau = Math.max(0, mauRow?.mau ?? 0);

  const realCashBalanceCop = incomeCollectedCop - expenseCashCop;
  const fullOperatingProfitCop = incomeCollectedCop - expenseTotalCop;
  const arpuCollectedCop = mau > 0 ? Math.round(incomeCollectedCop / mau) : 0;
  const breakEvenGapCop = Math.max(0, expenseTotalCop - incomeCollectedCop);
  const breakEvenReached = incomeCollectedCop >= expenseTotalCop && expenseTotalCop >= 0;

  return c.json({
    period: month ?? 'all_time',
    currency: 'COP',
    accountingRule:
      'Las impresiones y clics NO se contabilizan como dinero recibido. Solo ingresos con etapa collected entran en el balance de caja.',
    income: {
      estimatedCop: incomeEstimatedCop,
      invoicedCop: incomeInvoicedCop,
      collectedCop: incomeCollectedCop,
    },
    expenses: {
      totalOperatingCop: expenseTotalCop,
      cashPaidCop: expenseCashCop,
      laborAndDevelopmentCop: expenseLaborDevCop,
    },
    balance: {
      cashBalanceCop: realCashBalanceCop,
      netProfitIncludingLaborCop: fullOperatingProfitCop,
      breakEvenReached,
      breakEvenGapCop,
      mau,
      arpuCollectedCop,
    },
    projections: {
      threeMonthEstimatedRevenueCop: (incomeCollectedCop + incomeInvoicedCop) * 3,
      threeMonthOperatingCostCop: expenseTotalCop * 3,
    },
    byCategory,
  });
});
