import type { MiddlewareHandler } from 'hono';
import type { AdminRoleType, AppBindings, AuthUser } from '../types';
import { forbidden, unauthorized } from '../shared/errors';
import { verifyAccessToken } from '../shared/jwt';
import { generateId, sha256Hex } from '../shared/crypto';

export const requestContextMiddleware: MiddlewareHandler<AppBindings> = async (c, next) => {
  const requestId = generateId('req');
  const rawIp =
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'local';
  const ipHash = await sha256Hex(`${c.env.ANALYTICS_SALT || 'rumora'}:${rawIp}`);
  c.set('requestId', requestId);
  c.set('ipHash', ipHash);
  c.set('user', null);
  c.header('X-Request-Id', requestId);
  await next();
};

export const optionalAuthMiddleware: MiddlewareHandler<AppBindings> = async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const payload = await verifyAccessToken(token, c.env.JWT_SECRET);
    if (payload) {
      // Verify live user status and admin roles directly in D1 (never trust stale token roles alone)
      const userRow = await c.env.DB.prepare(
        `SELECT id, username, display_name, pseudonym, status, suspended_until
         FROM users WHERE id = ? AND deleted_at IS NULL`
      )
        .bind(payload.sub)
        .first<{
          id: string;
          username: string;
          display_name: string;
          pseudonym: string | null;
          status: string;
          suspended_until: string | null;
        }>();

      const sessionRow = await c.env.DB.prepare(
        `SELECT id FROM sessions WHERE id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > datetime('now')`
      )
        .bind(payload.sid, payload.sub)
        .first<{ id: string }>();

      if (userRow && sessionRow) {
        const rolesRes = await c.env.DB.prepare(
          `SELECT role FROM admin_roles WHERE user_id = ? AND revoked_at IS NULL`
        )
          .bind(userRow.id)
          .all<{ role: AdminRoleType }>();

        const user: AuthUser = {
          id: userRow.id,
          username: userRow.username,
          displayName: userRow.display_name,
          pseudonym: userRow.pseudonym,
          status: userRow.status,
          adminRoles: (rolesRes.results ?? []).map((r) => r.role),
          sessionId: sessionRow.id,
        };
        c.set('user', user);
      }
    }
  }
  await next();
};

export const requireAuth: MiddlewareHandler<AppBindings> = async (c, next) => {
  const user = c.get('user');
  if (!user) {
    throw unauthorized('Debes iniciar sesión para continuar');
  }
  if (user.status === 'suspended') {
    throw forbidden('Tu cuenta se encuentra suspendida temporalmente. Puedes enviar una apelación.');
  }
  if (user.status === 'deleted') {
    throw unauthorized('Cuenta eliminada');
  }
  await next();
};

export function requireAdminRole(allowedRoles: AdminRoleType[]): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) throw unauthorized();
    const hasRole = user.adminRoles.some(
      (r) => r === 'super_admin' || allowedRoles.includes(r)
    );
    if (!hasRole) {
      throw forbidden('Acceso restringido a administradores autorizados');
    }
    await next();
  };
}
