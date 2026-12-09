-- RUMORA Migration 0001: Initial Database Schema (Cloudflare D1 / SQLite)
-- Covers all 27+ core entities with foreign keys, composite indexes, soft-delete and privacy controls.

PRAGMA foreign_keys = ON;

-- 1. LOCATIONS (Hierarchical: country -> department -> municipality -> barrio/sector/university)
CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('country', 'department', 'municipality', 'sector', 'barrio', 'university')),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  approx_lat REAL,
  approx_lng REAL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_locations_parent ON locations(parent_id);
CREATE INDEX IF NOT EXISTS idx_locations_type ON locations(type, is_active);

-- 2. USERS
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  pseudonym TEXT,
  email TEXT UNIQUE,
  avatar_url TEXT,
  bio TEXT DEFAULT '',
  municipality_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  barrio_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  university_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  profile_visibility TEXT NOT NULL DEFAULT 'public' CHECK (profile_visibility IN ('public', 'community_only', 'private')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'muted', 'suspended', 'deleted')),
  suspended_until TEXT,
  onboarding_completed INTEGER NOT NULL DEFAULT 0,
  last_active_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_location ON users(municipality_id, barrio_id, university_id);
CREATE INDEX IF NOT EXISTS idx_users_last_active ON users(last_active_at);

-- 3. ACCOUNTS (OAuth identities; never stores Google passwords)
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'dev')),
  provider_account_id TEXT NOT NULL,
  provider_email TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider, provider_account_id)
);

CREATE INDEX IF NOT EXISTS idx_accounts_user ON accounts(user_id);

-- 4. SESSIONS (Hashed rotating refresh tokens)
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  token_family_id TEXT NOT NULL,
  platform TEXT DEFAULT 'unknown',
  device_name TEXT,
  ip_hash TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  replaced_by_session_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_sessions_family ON sessions(token_family_id);

-- 5. USER PREFERENCES
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  notify_comments INTEGER NOT NULL DEFAULT 1,
  notify_replies INTEGER NOT NULL DEFAULT 1,
  notify_reactions INTEGER NOT NULL DEFAULT 1,
  notify_join_requests INTEGER NOT NULL DEFAULT 1,
  notify_join_accepted INTEGER NOT NULL DEFAULT 1,
  notify_community_activity INTEGER NOT NULL DEFAULT 1,
  notify_trends INTEGER NOT NULL DEFAULT 1,
  notify_events INTEGER NOT NULL DEFAULT 1,
  quiet_hours_start TEXT,
  quiet_hours_end TEXT,
  interest_tags_json TEXT NOT NULL DEFAULT '[]',
  default_identity_mode TEXT NOT NULL DEFAULT 'public' CHECK (default_identity_mode IN ('public', 'pseudonym', 'anonymous')),
  allow_location_recommendations INTEGER NOT NULL DEFAULT 1,
  show_university_badge INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6. COMMUNITIES
CREATE TABLE IF NOT EXISTS communities (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  banner_url TEXT,
  category TEXT NOT NULL DEFAULT 'general',
  municipality_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  barrio_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  university_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  membership_mode TEXT NOT NULL DEFAULT 'open' CHECK (membership_mode IN ('open', 'approval')),
  rules_json TEXT NOT NULL DEFAULT '[]',
  owner_id TEXT NOT NULL REFERENCES users(id),
  member_count INTEGER NOT NULL DEFAULT 1,
  post_count INTEGER NOT NULL DEFAULT 0,
  is_abandoned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_communities_visibility ON communities(visibility, deleted_at);
CREATE INDEX IF NOT EXISTS idx_communities_location ON communities(municipality_id, barrio_id, university_id);
CREATE INDEX IF NOT EXISTS idx_communities_owner ON communities(owner_id);

-- 7. COMMUNITY ROLES
CREATE TABLE IF NOT EXISTS community_roles (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (name IN ('owner', 'moderator', 'member')),
  permissions_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(community_id, name)
);

-- 8. COMMUNITY MEMBERS (includes pending join requests & bans)
CREATE TABLE IF NOT EXISTS community_members (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id TEXT REFERENCES community_roles(id) ON DELETE SET NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'moderator', 'member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'rejected', 'banned', 'left')),
  request_message TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(community_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_community_members_user ON community_members(user_id, status);
CREATE INDEX IF NOT EXISTS idx_community_members_community ON community_members(community_id, status, role);

-- 9. COMMUNITY INVITES
CREATE TABLE IF NOT EXISTS community_invites (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
  inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  invite_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_community_invites_invitee ON community_invites(invitee_id, status);

-- 10. POSTS (9 types, mixed identity with strict anonymity separation)
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users(id),
  identity_mode TEXT NOT NULL DEFAULT 'public' CHECK (identity_mode IN ('public', 'pseudonym', 'anonymous')),
  anonymous_alias TEXT,
  post_type TEXT NOT NULL CHECK (post_type IN (
    'chisme', 'confesion', 'opinion', 'pregunta', 'historia',
    'meme', 'experiencia', 'recomendacion', 'evento'
  )),
  title TEXT,
  content TEXT NOT NULL,
  community_id TEXT REFERENCES communities(id) ON DELETE SET NULL,
  municipality_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  barrio_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  university_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  reaction_count INTEGER NOT NULL DEFAULT 0,
  upvote_count INTEGER NOT NULL DEFAULT 0,
  comment_count INTEGER NOT NULL DEFAULT 0,
  unique_interactor_count INTEGER NOT NULL DEFAULT 0,
  risk_score REAL NOT NULL DEFAULT 0,
  moderation_status TEXT NOT NULL DEFAULT 'active' CHECK (moderation_status IN ('active', 'needs_review', 'hidden', 'removed')),
  event_at TEXT,
  edited_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_posts_feed_recent ON posts(moderation_status, deleted_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_community ON posts(community_id, moderation_status, deleted_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_location ON posts(municipality_id, barrio_id, university_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_author ON posts(author_id, deleted_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_type ON posts(post_type, created_at DESC);

-- 11. POST MEDIA (Validated, compressed, EXIF-stripped objects in R2)
CREATE TABLE IF NOT EXISTS post_media (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL UNIQUE,
  thumbnail_key TEXT,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  exif_stripped INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_post_media_post ON post_media(post_id, position);

-- 12. COMMENTS (Threaded replies with mixed identity)
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  parent_comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id),
  identity_mode TEXT NOT NULL DEFAULT 'public' CHECK (identity_mode IN ('public', 'pseudonym', 'anonymous')),
  anonymous_alias TEXT,
  content TEXT NOT NULL,
  reaction_count INTEGER NOT NULL DEFAULT 0,
  risk_score REAL NOT NULL DEFAULT 0,
  moderation_status TEXT NOT NULL DEFAULT 'active' CHECK (moderation_status IN ('active', 'needs_review', 'hidden', 'removed')),
  edited_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, deleted_at, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_comments_parent ON comments(parent_comment_id);
CREATE INDEX IF NOT EXISTS idx_comments_author ON comments(author_id);

-- 13. REACTIONS (Deduplicated per user + target)
CREATE TABLE IF NOT EXISTS reactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id TEXT NOT NULL,
  reaction_type TEXT NOT NULL CHECK (reaction_type IN ('upvote', 'downvote', 'like', 'fire', 'laugh', 'support')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, target_type, target_id)
);

CREATE INDEX IF NOT EXISTS idx_reactions_target ON reactions(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_reactions_user ON reactions(user_id, created_at DESC);

-- 14. TAGS & POST_TAGS
CREATE TABLE IF NOT EXISTS tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  usage_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS post_tags (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_post_tags_tag ON post_tags(tag_id);

-- 15. POLLS, OPTIONS, VOTES
CREATE TABLE IF NOT EXISTS polls (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL UNIQUE REFERENCES posts(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  allow_vote_change INTEGER NOT NULL DEFAULT 1,
  is_closed INTEGER NOT NULL DEFAULT 0,
  closes_at TEXT,
  total_votes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS poll_options (
  id TEXT PRIMARY KEY,
  poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  position INTEGER NOT NULL,
  vote_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_poll_options_poll ON poll_options(poll_id, position);

CREATE TABLE IF NOT EXISTS poll_votes (
  id TEXT PRIMARY KEY,
  poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  option_id TEXT NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(poll_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_poll_votes_option ON poll_votes(option_id);

-- 16. REPORTS, MODERATION_ACTIONS, APPEALS
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL REFERENCES users(id),
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment', 'user', 'community')),
  target_id TEXT NOT NULL,
  community_id TEXT REFERENCES communities(id) ON DELETE SET NULL,
  category TEXT NOT NULL CHECK (category IN (
    'threat', 'harassment', 'extortion', 'impersonation', 'doxxing',
    'personal_data', 'non_consensual_intimate', 'violence', 'defamation',
    'illegal', 'spam', 'community_rule', 'other'
  )),
  details TEXT NOT NULL DEFAULT '',
  auto_risk_score REAL NOT NULL DEFAULT 0,
  scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('community', 'global')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved', 'dismissed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_reports_queue ON reports(scope, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_community ON reports(community_id, status);
CREATE INDEX IF NOT EXISTS idx_reports_target ON reports(target_type, target_id);

CREATE TABLE IF NOT EXISTS moderation_actions (
  id TEXT PRIMARY KEY,
  report_id TEXT REFERENCES reports(id) ON DELETE SET NULL,
  moderator_id TEXT NOT NULL REFERENCES users(id),
  scope TEXT NOT NULL CHECK (scope IN ('community', 'global')),
  community_id TEXT REFERENCES communities(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment', 'user', 'community')),
  target_id TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN (
    'dismiss', 'warn', 'hide_content', 'remove_content',
    'mute_user', 'community_ban', 'suspend_user', 'restore_content'
  )),
  reason TEXT NOT NULL,
  duration_hours INTEGER,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_mod_actions_target ON moderation_actions(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_mod_actions_created ON moderation_actions(created_at DESC);

CREATE TABLE IF NOT EXISTS appeals (
  id TEXT PRIMARY KEY,
  moderation_action_id TEXT NOT NULL REFERENCES moderation_actions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewer_id TEXT REFERENCES users(id),
  resolution_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status, created_at DESC);

-- 17. NOTIFICATIONS & DEVICE TOKENS (FCM)
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN (
    'comment', 'reply', 'reaction', 'join_request', 'join_accepted',
    'community_activity', 'trend', 'event', 'moderation', 'system'
  )),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  dedup_key TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_dedup ON notifications(user_id, dedup_key);

CREATE TABLE IF NOT EXISTS device_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_device_tokens_user ON device_tokens(user_id, is_active);

-- 18. LOCAL ADVERTISING (No PII shared with advertisers)
CREATE TABLE IF NOT EXISTS advertisers (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  business_name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (
    'restaurant', 'cafe', 'bar', 'gym', 'store', 'commerce', 'events', 'other'
  )),
  description TEXT NOT NULL DEFAULT '',
  logo_url TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  website_url TEXT,
  municipality_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  barrio_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_advertisers_owner ON advertisers(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_advertisers_status ON advertisers(status);

CREATE TABLE IF NOT EXISTS advertisements (
  id TEXT PRIMARY KEY,
  advertiser_id TEXT NOT NULL REFERENCES advertisers(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  image_url TEXT,
  cta_label TEXT NOT NULL DEFAULT 'Ver más',
  target_url TEXT NOT NULL,
  target_municipality_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  target_barrio_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  target_university_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  target_tags_json TEXT NOT NULL DEFAULT '[]',
  frequency_cap_per_user_day INTEGER NOT NULL DEFAULT 3,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('draft', 'pending', 'approved', 'active', 'paused', 'rejected', 'ended')),
  rejection_reason TEXT,
  starts_at TEXT,
  ends_at TEXT,
  impression_count INTEGER NOT NULL DEFAULT 0,
  click_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ads_serving ON advertisements(status, target_municipality_id, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS ad_events (
  id TEXT PRIMARY KEY,
  ad_id TEXT NOT NULL REFERENCES advertisements(id) ON DELETE CASCADE,
  user_hash TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
  approx_location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ad_events_ad ON ad_events(ad_id, event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_events_cap ON ad_events(ad_id, user_hash, event_type, created_at DESC);

-- 19. ANALYTICS EVENTS (Aggregated, no unnecessary PII)
CREATE TABLE IF NOT EXISTS analytics_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  actor_hash TEXT NOT NULL,
  approx_location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
  entity_type TEXT,
  entity_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_analytics_type_date ON analytics_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analytics_actor_date ON analytics_events(actor_hash, created_at DESC);

-- 20. ADMIN ROLES & AUDIT LOGS
CREATE TABLE IF NOT EXISTS admin_roles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'global_moderator', 'finance_admin', 'ads_admin')),
  granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  granted_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at TEXT,
  UNIQUE(user_id, role)
);

CREATE INDEX IF NOT EXISTS idx_admin_roles_active ON admin_roles(user_id, revoked_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_id, created_at DESC);

-- 21. USER BLOCKS & FOLLOWS
CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks(blocked_id);

CREATE TABLE IF NOT EXISTS follows (
  follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('user', 'community')),
  target_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (follower_id, target_type, target_id)
);

CREATE INDEX IF NOT EXISTS idx_follows_target ON follows(target_type, target_id);

-- 22. FINANCIAL LEDGER (Income estimated/invoiced/collected + expenses incl. unpaid labor)
CREATE TABLE IF NOT EXISTS financial_entries (
  id TEXT PRIMARY KEY,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('income', 'expense')),
  stage TEXT NOT NULL CHECK (stage IN ('estimated', 'invoiced', 'collected', 'accrued', 'paid')),
  category TEXT NOT NULL CHECK (category IN (
    'ad_revenue', 'sponsorship', 'infrastructure', 'services',
    'maintenance', 'labor_development', 'reserves', 'other'
  )),
  amount_cop INTEGER NOT NULL CHECK (amount_cop >= 0),
  description TEXT NOT NULL,
  advertiser_id TEXT REFERENCES advertisers(id) ON DELETE SET NULL,
  reference_month TEXT NOT NULL,
  recorded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_financial_month ON financial_entries(reference_month, entry_type, stage);

-- 23. INTERNAL QUOTA & OPERATIONAL BUDGET GUARD
CREATE TABLE IF NOT EXISTS quota_usage (
  metric_key TEXT NOT NULL,
  period_key TEXT NOT NULL,
  used_value INTEGER NOT NULL DEFAULT 0,
  limit_value INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (metric_key, period_key)
);

-- 24. PLATFORM CONFIG (Key-value configurable runtime settings, e.g. ad frequency)
CREATE TABLE IF NOT EXISTS platform_config (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO platform_config (key, value_json) VALUES
  ('ad_frequency_min_posts', '8'),
  ('ad_frequency_max_posts', '12'),
  ('map_k_anonymity_min_authors', '3'),
  ('media_max_bytes', '512000'),
  ('degradation_mode', '"normal"');
