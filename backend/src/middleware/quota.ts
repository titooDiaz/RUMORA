import type { Env } from '../types';

/**
 * Internal operational budget guard (Phase 22).
 * Tracks estimated daily Worker requests, D1 writes, and monthly R2 storage/uploads
 * so RUMORA can raise alerts and degrade gracefully before hitting Cloudflare Free Tier limits.
 * NOTE: This is an internal application estimator, NOT an official Cloudflare billing cap.
 */

export const QUOTA_LIMITS = {
  worker_requests_daily: 100_000,
  d1_writes_daily: 100_000,
  r2_class_a_monthly: 1_000_000,
  r2_storage_bytes_monthly: 10 * 1024 * 1024 * 1024, // 10 GB
} as const;

export type QuotaMetricKey = keyof typeof QUOTA_LIMITS;

export function getPeriodKey(metric: QuotaMetricKey): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  if (metric.endsWith('_monthly')) return `${yyyy}-${mm}`;
  return `${yyyy}-${mm}-${dd}`;
}

export async function incrementQuota(
  db: D1Database,
  metric: QuotaMetricKey,
  delta = 1
): Promise<{ used: number; limit: number; ratio: number; status: 'ok' | 'warning' | 'degraded' | 'blocked' }> {
  const period = getPeriodKey(metric);
  const limit = QUOTA_LIMITS[metric];

  await db
    .prepare(
      `INSERT INTO quota_usage (metric_key, period_key, used_value, limit_value, updated_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(metric_key, period_key) DO UPDATE SET
         used_value = used_value + excluded.used_value,
         updated_at = datetime('now')`
    )
    .bind(metric, period, delta, limit)
    .run();

  const row = await db
    .prepare(`SELECT used_value, limit_value FROM quota_usage WHERE metric_key = ? AND period_key = ?`)
    .bind(metric, period)
    .first<{ used_value: number; limit_value: number }>();

  const used = row?.used_value ?? delta;
  const ratio = limit > 0 ? used / limit : 0;
  const status =
    ratio >= 0.95 ? 'blocked' : ratio >= 0.85 ? 'degraded' : ratio >= 0.7 ? 'warning' : 'ok';

  return { used, limit, ratio, status };
}

export async function getQuotaSnapshot(env: Env) {
  const metrics: QuotaMetricKey[] = [
    'worker_requests_daily',
    'd1_writes_daily',
    'r2_class_a_monthly',
    'r2_storage_bytes_monthly',
  ];
  const results = [];
  for (const metric of metrics) {
    const period = getPeriodKey(metric);
    const limit = QUOTA_LIMITS[metric];
    const row = await env.DB.prepare(
      `SELECT used_value, limit_value, updated_at FROM quota_usage WHERE metric_key = ? AND period_key = ?`
    )
      .bind(metric, period)
      .first<{ used_value: number; limit_value: number; updated_at: string }>();
    const used = row?.used_value ?? 0;
    const ratio = limit > 0 ? used / limit : 0;
    results.push({
      metric,
      period,
      used,
      limit,
      percent: Number((ratio * 100).toFixed(2)),
      status: ratio >= 0.95 ? 'blocked' : ratio >= 0.85 ? 'degraded' : ratio >= 0.7 ? 'warning' : 'ok',
      updatedAt: row?.updated_at ?? null,
    });
  }
  return {
    disclaimer:
      'Estimación operativa interna del Worker. No reemplaza los medidores oficiales del Cloudflare Dashboard.',
    metrics: results,
  };
}
