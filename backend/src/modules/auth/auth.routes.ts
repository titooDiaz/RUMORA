import { Hono } from 'hono';
import { z } from 'zod';
import type { AdminRoleType, AppBindings } from '../../types';
import { badRequest, conflict, forbidden, unauthorized } from '../../shared/errors';
import { generateId, generateRandomToken, sha256Hex } from '../../shared/crypto';
import { signAccessToken } from '../../shared/jwt';
import { requireAuth } from '../../middleware/auth';
import { rateLimit } from '../../middleware/rateLimit';
import { recordAnalyticsEvent, writeAuditLog } from '../../shared/audit';

const googleLoginSchema = z.object({
  idToken: z.string().min(20),
  platform: z.enum(['android', 'ios', 'web']).optional().default('android'),
  deviceName: z.string().max(120).optional(),
});

const devLoginSchema = z.object({
  email: z.string().email(),
  username: z
    .string()
    .min(3)
    .max(30)
    .regex(/^[a-zA-Z0-9_]+$/)
    .optional(),
  displayName: z.string().min(1).max(60).optional(),
  platform: z.enum(['android', 'ios', 'web']).optional().default('android'),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(20),
});

interface VerifiedGoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture?: string;
}

async function verifyGoogleIdToken(
  idToken: string,
  allowedClientIdsRaw?: string
): Promise<VerifiedGoogleProfile> {
  // Official Google tokeninfo verification endpoint (verifies signature, exp, iss)
  const resp = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
  );
  if (!resp.ok) {
    throw unauthorized('Token de Google inválido o expirado');
  }
  const data = (await resp.json()) as {
    sub?: string;
    email?: string;
    email_verified?: string | boolean;
    name?: string;
    picture?: string;
    aud?: string;
    iss?: string;
    exp?: string;
  };

  if (!data.sub || !data.email) {
    throw unauthorized('Token de Google incompleto');
  }

  const validIssuers = new Set(['accounts.google.com', 'https://accounts.google.com']);
  if (data.iss && !validIssuers.has(data.iss)) {
    throw unauthorized('Emisor de token Google no autorizado');
  }

  const allowedClientIds = (allowedClientIdsRaw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (allowedClientIds.length > 0 && (!data.aud || !allowedClientIds.includes(data.aud))) {
    throw unauthorized('Audiencia de token Google no coincide con la aplicación RUMORA');
  }

  const exp = Number(data.exp || 0);
  if (exp > 0 && exp <= Math.floor(Date.now() / 1000)) {
    throw unauthorized('Token de Google expirado');
  }

  return {
    sub: data.sub,
    email: data.email.toLowerCase(),
    emailVerified: data.email_verified === true || data.email_verified === 'true',
    name: data.name || data.email.split('@')[0] || 'Usuario RUMORA',
    picture: data.picture,
  };
}

async function createUserSessionBundle(
  db: D1Database,
  jwtSecret: string,
  user: { id: string; username: string; display_name: string },
  options: { platform: string; deviceName?: string; ipHash: string; tokenFamilyId?: string }
) {
  const sessionId = generateId('ses');
  const familyId = options.tokenFamilyId ?? generateId('fam');
  const refreshToken = generateRandomToken(32);
  const refreshHash = await sha256Hex(refreshToken);

  const rolesRes = await db
    .prepare(`SELECT role FROM admin_roles WHERE user_id = ? AND revoked_at IS NULL`)
    .bind(user.id)
    .all<{ role: AdminRoleType }>();
  const adminRoles = (rolesRes.results ?? []).map((r) => r.role);

  await db
    .prepare(
      `INSERT INTO sessions (id, user_id, refresh_token_hash, token_family_id, platform, device_name, ip_hash, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '+30 days'))`
    )
    .bind(
      sessionId,
      user.id,
      refreshHash,
      familyId,
      options.platform,
      options.deviceName ?? null,
      options.ipHash
    )
    .run();

  await db
    .prepare(`UPDATE users SET last_active_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`)
    .bind(user.id)
    .run();

  const accessToken = await signAccessToken(
    {
      sub: user.id,
      sid: sessionId,
      username: user.username,
      roles: adminRoles,
    },
    jwtSecret,
    900
  );

  return {
    accessToken,
    refreshToken,
    expiresIn: 900,
    sessionId,
    adminRoles,
  };
}

async function findOrCreateOAuthUser(
  db: D1Database,
  provider: 'google' | 'dev',
  profile: { sub: string; email: string; emailVerified: boolean; name: string; picture?: string; preferredUsername?: string }
) {
  const existingAccount = await db
    .prepare(`SELECT user_id FROM accounts WHERE provider = ? AND provider_account_id = ?`)
    .bind(provider, profile.sub)
    .first<{ user_id: string }>();

  if (existingAccount) {
    const user = await db
      .prepare(
        `SELECT id, username, display_name, pseudonym, email, avatar_url, bio,
                municipality_id, barrio_id, university_id, profile_visibility, status, onboarding_completed
         FROM users WHERE id = ? AND deleted_at IS NULL`
      )
      .bind(existingAccount.user_id)
      .first<Record<string, unknown>>();
    if (!user) throw unauthorized('Esta cuenta fue eliminada');
    if (user.status === 'suspended') {
      throw forbidden('Tu cuenta está suspendida temporalmente');
    }
    return { user, isNewUser: false };
  }

  // Generate unique clean username
  const baseUsername = (
    profile.preferredUsername ||
    profile.email.split('@')[0] ||
    'rumora_user'
  )
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 22) || 'vecino';

  let username = baseUsername;
  const taken = await db.prepare(`SELECT id FROM users WHERE username = ?`).bind(username).first();
  if (taken) {
    username = `${baseUsername}_${Math.floor(1000 + Math.random() * 8999)}`;
  }

  const userId = generateId('usr');
  const accountId = generateId('acc');

  await db
    .prepare(
      `INSERT INTO users (id, username, display_name, email, avatar_url, municipality_id, last_active_at)
       VALUES (?, ?, ?, ?, ?, 'loc_bucaramanga', datetime('now'))`
    )
    .bind(userId, username, profile.name, profile.email, profile.picture ?? null)
    .run();

  await db
    .prepare(
      `INSERT INTO accounts (id, user_id, provider, provider_account_id, provider_email, email_verified)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(accountId, userId, provider, profile.sub, profile.email, profile.emailVerified ? 1 : 0)
    .run();

  await db.prepare(`INSERT INTO user_preferences (user_id) VALUES (?)`).bind(userId).run();

  const user = await db
    .prepare(
      `SELECT id, username, display_name, pseudonym, email, avatar_url, bio,
              municipality_id, barrio_id, university_id, profile_visibility, status, onboarding_completed
       FROM users WHERE id = ?`
    )
    .bind(userId)
    .first<Record<string, unknown>>();

  return { user: user!, isNewUser: true };
}

export const authRoutes = new Hono<AppBindings>();

// POST /api/v1/auth/google
authRoutes.post(
  '/google',
  rateLimit({ keyPrefix: 'auth_google', maxRequests: 20, windowMs: 60_000 }),
  async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = googleLoginSchema.safeParse(body);
    if (!parsed.success) {
      throw badRequest('Datos de inicio de sesión inválidos', parsed.error.flatten());
    }

    const googleProfile = await verifyGoogleIdToken(
      parsed.data.idToken,
      c.env.GOOGLE_CLIENT_IDS
    );

    const { user, isNewUser } = await findOrCreateOAuthUser(c.env.DB, 'google', googleProfile);
    const session = await createUserSessionBundle(
      c.env.DB,
      c.env.JWT_SECRET,
      {
        id: String(user.id),
        username: String(user.username),
        display_name: String(user.display_name),
      },
      {
        platform: parsed.data.platform,
        deviceName: parsed.data.deviceName,
        ipHash: c.get('ipHash'),
      }
    );

    await recordAnalyticsEvent(c.env, {
      eventType: isNewUser ? 'user_signup' : 'user_login',
      userId: String(user.id),
      approxLocationId: (user.barrio_id as string) || (user.municipality_id as string) || null,
    });

    return c.json({
      isNewUser,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      expiresIn: session.expiresIn,
      user: {
        ...user,
        adminRoles: session.adminRoles,
        isAdmin: session.adminRoles.length > 0,
      },
    });
  }
);

// POST /api/v1/auth/dev-login (strictly restricted to ENVIRONMENT=development / test)
authRoutes.post('/dev-login', async (c) => {
  if (c.env.ENVIRONMENT !== 'development' && c.env.ENVIRONMENT !== 'test') {
    throw forbidden('Dev login está deshabilitado en producción');
  }
  const body = await c.req.json().catch(() => null);
  const parsed = devLoginSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest('Datos inválidos para dev login', parsed.error.flatten());
  }

  const email = parsed.data.email.toLowerCase();
  const { user, isNewUser } = await findOrCreateOAuthUser(c.env.DB, 'dev', {
    sub: `dev:${email}`,
    email,
    emailVerified: true,
    name: parsed.data.displayName || parsed.data.username || email.split('@')[0] || 'Tester',
    preferredUsername: parsed.data.username,
  });

  const session = await createUserSessionBundle(
    c.env.DB,
    c.env.JWT_SECRET,
    {
      id: String(user.id),
      username: String(user.username),
      display_name: String(user.display_name),
    },
    {
      platform: parsed.data.platform,
      ipHash: c.get('ipHash'),
    }
  );

  await recordAnalyticsEvent(c.env, {
    eventType: isNewUser ? 'user_signup' : 'user_login',
    userId: String(user.id),
    approxLocationId: (user.barrio_id as string) || (user.municipality_id as string) || null,
  });

  return c.json({
    isNewUser,
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresIn: session.expiresIn,
    user: {
      ...user,
      adminRoles: session.adminRoles,
      isAdmin: session.adminRoles.length > 0,
    },
  });
});

// POST /api/v1/auth/refresh (with rotating token reuse detection)
authRoutes.post(
  '/refresh',
  rateLimit({ keyPrefix: 'auth_refresh', maxRequests: 30, windowMs: 60_000 }),
  async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = refreshSchema.safeParse(body);
    if (!parsed.success) {
      throw badRequest('Refresh token requerido');
    }

    const hash = await sha256Hex(parsed.data.refreshToken);
    const sessionRow = await c.env.DB.prepare(
      `SELECT id, user_id, token_family_id, platform, device_name, expires_at, revoked_at, replaced_by_session_id
       FROM sessions WHERE refresh_token_hash = ?`
    )
      .bind(hash)
      .first<{
        id: string;
        user_id: string;
        token_family_id: string;
        platform: string;
        device_name: string | null;
        expires_at: string;
        revoked_at: string | null;
        replaced_by_session_id: string | null;
      }>();

    if (!sessionRow) {
      throw unauthorized('Sesión inválida');
    }

    // Reuse detection: if an already-rotated token is presented again, revoke entire token family!
    if (sessionRow.revoked_at || sessionRow.replaced_by_session_id) {
      await c.env.DB.prepare(
        `UPDATE sessions SET revoked_at = datetime('now') WHERE token_family_id = ? AND revoked_at IS NULL`
      )
        .bind(sessionRow.token_family_id)
        .run();
      await writeAuditLog(c.env.DB, {
        actorId: sessionRow.user_id,
        action: 'session_reuse_detected',
        targetType: 'session_family',
        targetId: sessionRow.token_family_id,
        ipHash: c.get('ipHash'),
      });
      throw unauthorized('Reutilización de token detectada. Por seguridad se cerraron las sesiones.');
    }

    const user = await c.env.DB.prepare(
      `SELECT id, username, display_name, status FROM users WHERE id = ? AND deleted_at IS NULL`
    )
      .bind(sessionRow.user_id)
      .first<{ id: string; username: string; display_name: string; status: string }>();

    if (!user || user.status === 'suspended' || user.status === 'deleted') {
      throw unauthorized('Cuenta inactiva o suspendida');
    }

    const nextSession = await createUserSessionBundle(c.env.DB, c.env.JWT_SECRET, user, {
      platform: sessionRow.platform,
      deviceName: sessionRow.device_name ?? undefined,
      ipHash: c.get('ipHash'),
      tokenFamilyId: sessionRow.token_family_id,
    });

    await c.env.DB.prepare(
      `UPDATE sessions SET revoked_at = datetime('now'), replaced_by_session_id = ? WHERE id = ?`
    )
      .bind(nextSession.sessionId, sessionRow.id)
      .run();

    return c.json({
      accessToken: nextSession.accessToken,
      refreshToken: nextSession.refreshToken,
      expiresIn: nextSession.expiresIn,
    });
  }
);

// POST /api/v1/auth/logout
authRoutes.post('/logout', requireAuth, async (c) => {
  const user = c.get('user')!;
  const allDevices = c.req.query('all') === 'true';

  if (allDevices) {
    await c.env.DB.prepare(`UPDATE sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`)
      .bind(user.id)
      .run();
  } else {
    await c.env.DB.prepare(`UPDATE sessions SET revoked_at = datetime('now') WHERE id = ?`)
      .bind(user.sessionId)
      .run();
  }

  return c.json({ success: true });
});

// GET /api/v1/auth/me
authRoutes.get('/me', requireAuth, async (c) => {
  const authUser = c.get('user')!;
  const profile = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.pseudonym, u.email, u.avatar_url, u.bio,
            u.municipality_id, u.barrio_id, u.university_id, u.profile_visibility,
            u.status, u.onboarding_completed, u.created_at,
            lm.name AS municipality_name, lb.name AS barrio_name, lu.name AS university_name
     FROM users u
     LEFT JOIN locations lm ON lm.id = u.municipality_id
     LEFT JOIN locations lb ON lb.id = u.barrio_id
     LEFT JOIN locations lu ON lu.id = u.university_id
     WHERE u.id = ? AND u.deleted_at IS NULL`
  )
    .bind(authUser.id)
    .first<Record<string, unknown>>();

  if (!profile) throw unauthorized();

  const prefs = await c.env.DB.prepare(`SELECT * FROM user_preferences WHERE user_id = ?`)
    .bind(authUser.id)
    .first<Record<string, unknown>>();

  return c.json({
    user: {
      ...profile,
      adminRoles: authUser.adminRoles,
      isAdmin: authUser.adminRoles.length > 0,
    },
    preferences: prefs ?? null,
  });
});

// DELETE /api/v1/auth/account (Ley 1581 data erasure / account deletion)
authRoutes.delete('/account', requireAuth, async (c) => {
  const user = c.get('user')!;
  const anonymizedHandle = `deleted_${user.id.slice(-10)}`;

  await c.env.DB.prepare(
    `UPDATE sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
  )
    .bind(user.id)
    .run();

  await c.env.DB.prepare(`DELETE FROM device_tokens WHERE user_id = ?`).bind(user.id).run();
  await c.env.DB.prepare(`DELETE FROM accounts WHERE user_id = ?`).bind(user.id).run();
  await c.env.DB.prepare(
    `UPDATE users
     SET username = ?, display_name = 'Usuario eliminado', pseudonym = NULL,
         email = NULL, avatar_url = NULL, bio = '',
         municipality_id = NULL, barrio_id = NULL, university_id = NULL,
         status = 'deleted', deleted_at = datetime('now'), updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(anonymizedHandle, user.id)
    .run();

  await writeAuditLog(c.env.DB, {
    actorId: user.id,
    action: 'account_deleted_by_user',
    targetType: 'user',
    targetId: user.id,
    ipHash: c.get('ipHash'),
  });

  return c.json({
    success: true,
    message: 'Tu cuenta ha sido eliminada y tus sesiones han sido revocadas.',
  });
});

// Unused import guard
void conflict;
