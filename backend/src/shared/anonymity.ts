import { hmacSha256Hex } from './crypto';
import type { IdentityMode } from '../types';

export interface PublicAuthorDTO {
  identityMode: IdentityMode;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  authorId: string | null;
  isAnonymous: boolean;
}

export interface RawAuthorRow {
  author_id: string;
  identity_mode: IdentityMode;
  anonymous_alias: string | null;
  author_username?: string | null;
  author_display_name?: string | null;
  author_pseudonym?: string | null;
  author_avatar_url?: string | null;
}

/**
 * Generates a deterministic per-post anonymous alias so users can follow a thread
 * without ever exposing the author's true user_id or cross-post identity.
 */
export async function generateAnonymousAlias(
  anonSalt: string,
  postId: string,
  userId: string
): Promise<string> {
  const hex = await hmacSha256Hex(anonSalt, `${postId}:${userId}`);
  const code = parseInt(hex.slice(0, 4), 16) % 9000 + 1000;
  return `Anónimo #${code}`;
}

/**
 * Strict public author sanitizer.
 * NEVER exposes authorId, username, or avatarUrl when identity_mode === 'anonymous'.
 * Community moderators and regular users ALWAYS receive this sanitized structure.
 */
export function sanitizePublicAuthor(row: RawAuthorRow): PublicAuthorDTO {
  if (row.identity_mode === 'anonymous') {
    return {
      identityMode: 'anonymous',
      displayName: row.anonymous_alias || 'Anónimo',
      username: null,
      avatarUrl: null,
      authorId: null,
      isAnonymous: true,
    };
  }

  if (row.identity_mode === 'pseudonym') {
    const pseudo = row.author_pseudonym?.trim() || `Vecino_${row.author_username?.slice(0, 4) ?? 'BGA'}`;
    return {
      identityMode: 'pseudonym',
      displayName: pseudo,
      username: null,
      avatarUrl: null,
      authorId: null,
      isAnonymous: false,
    };
  }

  return {
    identityMode: 'public',
    displayName: row.author_display_name || row.author_username || 'Usuario',
    username: row.author_username ?? null,
    avatarUrl: row.author_avatar_url ?? null,
    authorId: row.author_id,
    isAnonymous: false,
  };
}
