export interface Env {
  DB: D1Database;
  MEDIA?: R2Bucket;
  ENVIRONMENT: string;
  API_VERSION: string;
  MEDIA_STORAGE_MODE?: string;
  ADMIN_BOOTSTRAP_USERNAME?: string;
  ADMIN_BOOTSTRAP_SECRET?: string;
  CORS_ORIGINS?: string;
  JWT_SECRET: string;
  ANON_SALT: string;
  ANALYTICS_SALT?: string;
  GOOGLE_CLIENT_IDS?: string;
  FCM_PROJECT_ID?: string;
  FCM_CLIENT_EMAIL?: string;
  FCM_PRIVATE_KEY?: string;
}

export type AdminRoleType = 'super_admin' | 'global_moderator' | 'finance_admin' | 'ads_admin';
export type IdentityMode = 'public' | 'pseudonym' | 'anonymous';
export type PostType =
  | 'chisme'
  | 'confesion'
  | 'opinion'
  | 'pregunta'
  | 'historia'
  | 'meme'
  | 'experiencia'
  | 'recomendacion'
  | 'evento';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  pseudonym: string | null;
  status: string;
  adminRoles: AdminRoleType[];
  sessionId: string;
}

export interface AppVariables {
  user: AuthUser | null;
  requestId: string;
  ipHash: string;
}

export interface AppBindings {
  Bindings: Env;
  Variables: AppVariables;
}
