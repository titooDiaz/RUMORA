import type { Env } from '../types';
import { generateId, sha256Hex } from './crypto';

export async function writeAuditLog(
  db: D1Database,
  params: {
    actorId: string | null;
    action: string;
    targetType: string;
    targetId?: string | null;
    metadata?: Record<string, unknown>;
    ipHash?: string | null;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, metadata_json, ip_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      generateId('aud'),
      params.actorId,
      params.action,
      params.targetType,
      params.targetId ?? null,
      JSON.stringify(params.metadata ?? {}),
      params.ipHash ?? null
    )
    .run();
}

export async function recordAnalyticsEvent(
  env: Env,
  params: {
    eventType: string;
    userId: string;
    approxLocationId?: string | null;
    entityType?: string | null;
    entityId?: string | null;
  }
): Promise<void> {
  const actorHash = await sha256Hex(`${env.ANALYTICS_SALT || 'rumora_analytics'}:${params.userId}`);
  await env.DB.prepare(
    `INSERT INTO analytics_events (id, event_type, actor_hash, approx_location_id, entity_type, entity_id)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(
      generateId('evt'),
      params.eventType,
      actorHash,
      params.approxLocationId ?? null,
      params.entityType ?? null,
      params.entityId ?? null
    )
    .run();
}
