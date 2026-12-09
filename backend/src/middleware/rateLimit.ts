import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from '../types';
import { tooManyRequests } from '../shared/errors';

interface BucketEntry {
  count: number;
  resetAt: number;
}

const memoryBuckets = new Map<string, BucketEntry>();

export function resetRateLimitsForTests(): void {
  memoryBuckets.clear();
}

export function rateLimit(options: {
  keyPrefix: string;
  maxRequests: number;
  windowMs: number;
}): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const user = c.get('user');
    const subject = user ? `u:${user.id}` : `ip:${c.get('ipHash')}`;
    const key = `${options.keyPrefix}:${subject}`;
    const now = Date.now();

    const current = memoryBuckets.get(key);
    if (!current || current.resetAt <= now) {
      memoryBuckets.set(key, { count: 1, resetAt: now + options.windowMs });
    } else if (current.count >= options.maxRequests) {
      const retrySeconds = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      c.header('Retry-After', String(retrySeconds));
      throw tooManyRequests();
    } else {
      current.count += 1;
    }

    // Opportunistic cleanup to keep isolate memory bounded
    if (memoryBuckets.size > 5000) {
      for (const [k, v] of memoryBuckets.entries()) {
        if (v.resetAt <= now) memoryBuckets.delete(k);
      }
    }

    await next();
  };
}
