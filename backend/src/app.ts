import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppBindings } from './types';
import { AppError } from './shared/errors';
import { optionalAuthMiddleware, requestContextMiddleware } from './middleware/auth';
import { incrementQuota } from './middleware/quota';
import { authRoutes } from './modules/auth/auth.routes';
import { usersRoutes } from './modules/users/users.routes';
import { locationsRoutes } from './modules/locations/locations.routes';
import { communitiesRoutes } from './modules/communities/communities.routes';
import { postsRoutes } from './modules/posts/posts.routes';
import { commentsRoutes } from './modules/comments/comments.routes';
import { reactionsRoutes } from './modules/reactions/reactions.routes';
import { pollsRoutes } from './modules/polls/polls.routes';
import { feedRoutes } from './modules/feed/feed.routes';
import { trendsRoutes } from './modules/trends/trends.routes';
import { mapRoutes } from './modules/map/map.routes';
import { notificationsRoutes } from './modules/notifications/notifications.routes';
import { moderationRoutes } from './modules/moderation/moderation.routes';
import { advertisingRoutes } from './modules/advertising/advertising.routes';
import { financeRoutes } from './modules/finance/finance.routes';
import { adminRoutes } from './modules/admin/admin.routes';
import { searchRoutes } from './modules/search/search.routes';
import { openApiSpec } from './openapi';

export function createApp() {
  const app = new Hono<AppBindings>();

  app.use('*', async (c, next) => {
    const originsRaw = c.env.CORS_ORIGINS || '*';
    const allowed = originsRaw === '*' ? '*' : originsRaw.split(',').map((s) => s.trim());
    return cors({
      origin: allowed,
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      maxAge: 86400,
    })(c, next);
  });

  app.use('*', requestContextMiddleware);
  app.use('/api/v1/*', optionalAuthMiddleware);

  // Track internal request quota asynchronously (skip health/openapi)
  app.use('/api/v1/*', async (c, next) => {
    await next();
    const path = c.req.path;
    if (path !== '/api/v1/health' && path !== '/api/v1/openapi.json') {
      try {
        await incrementQuota(c.env.DB, 'worker_requests_daily', 1);
      } catch {
        // never fail user request on quota telemetry error
      }
    }
  });

  // Health & API documentation
  app.get('/api/v1/health', (c) =>
    c.json({
      service: 'RUMORA API',
      status: 'ok',
      version: c.env.API_VERSION || '1.0.0',
      environment: c.env.ENVIRONMENT || 'development',
      timestamp: new Date().toISOString(),
    })
  );

  app.get('/api/v1/openapi.json', (c) => c.json(openApiSpec));

  // Domain Modules
  app.route('/api/v1/auth', authRoutes);
  app.route('/api/v1/users', usersRoutes);
  app.route('/api/v1/locations', locationsRoutes);
  app.route('/api/v1/communities', communitiesRoutes);
  app.route('/api/v1/posts', postsRoutes);
  app.route('/api/v1', commentsRoutes);
  app.route('/api/v1/reactions', reactionsRoutes);
  app.route('/api/v1/polls', pollsRoutes);
  app.route('/api/v1/feed', feedRoutes);
  app.route('/api/v1/trends', trendsRoutes);
  app.route('/api/v1/map', mapRoutes);
  app.route('/api/v1/notifications', notificationsRoutes);
  app.route('/api/v1/moderation', moderationRoutes);
  app.route('/api/v1/ads', advertisingRoutes);
  app.route('/api/v1/finance', financeRoutes);
  app.route('/api/v1/admin', adminRoutes);
  app.route('/api/v1/search', searchRoutes);

  app.notFound((c) =>
    c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: `Ruta no encontrada: ${c.req.method} ${c.req.path}`,
          requestId: c.get('requestId'),
        },
      },
      404
    )
  );

  app.onError((err, c) => {
    if (err instanceof AppError) {
      return c.json(
        {
          error: {
            code: err.code,
            message: err.message,
            details: err.details,
            requestId: c.get('requestId'),
          },
        },
        err.status
      );
    }
    return c.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Error interno del servidor',
          requestId: c.get('requestId'),
        },
      },
      500
    );
  });

  return app;
}
