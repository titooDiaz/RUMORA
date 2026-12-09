# RUMORA — Esquema de Base de Datos y Diccionario (FASE 2)

**Motor:** Cloudflare D1 (SQLite 3 compatible)  
**Migraciones versionadas:**
- [0001_initial_schema.sql](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/backend/migrations/0001_initial_schema.sql)
- [0002_seed_bucaramanga_locations.sql](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/backend/migrations/0002_seed_bucaramanga_locations.sql)

---

## 1. Diagrama Entidad-Relación (Core)

```mermaid
erDiagram
    LOCATIONS ||--o{ LOCATIONS : "parent_id"
    LOCATIONS ||--o{ USERS : "municipality/barrio/university"
    USERS ||--o{ ACCOUNTS : "oauth"
    USERS ||--o{ SESSIONS : "refresh_tokens"
    USERS ||--|| USER_PREFERENCES : "settings"
    USERS ||--o{ COMMUNITIES : "owns"
    COMMUNITIES ||--o{ COMMUNITY_ROLES : "defines"
    COMMUNITIES ||--o{ COMMUNITY_MEMBERS : "membership"
    USERS ||--o{ COMMUNITY_MEMBERS : "joins"
    USERS ||--o{ POSTS : "authors (internal)"
    COMMUNITIES ||--o{ POSTS : "contains"
    POSTS ||--o{ POST_MEDIA : "attachments"
    POSTS ||--o{ COMMENTS : "thread"
    POSTS ||--o| POLLS : "has_poll"
    POLLS ||--o{ POLL_OPTIONS : "options"
    POLL_OPTIONS ||--o{ POLL_VOTES : "votes"
    POSTS ||--o{ POST_TAGS : "tagged"
    TAGS ||--o{ POST_TAGS : "tags"
    USERS ||--o{ REACTIONS : "reacts"
    USERS ||--o{ REPORTS : "reports"
    REPORTS ||--o{ MODERATION_ACTIONS : "actions"
    MODERATION_ACTIONS ||--o{ APPEALS : "appeals"
    USERS ||--o{ NOTIFICATIONS : "receives"
    USERS ||--o{ DEVICE_TOKENS : "fcm"
    USERS ||--o{ ADVERTISERS : "manages"
    ADVERTISERS ||--o{ ADVERTISEMENTS : "campaigns"
    ADVERTISEMENTS ||--o{ AD_EVENTS : "metrics"
    USERS ||--o{ ADMIN_ROLES : "rbac"
    USERS ||--o{ AUDIT_LOGS : "audits"
    USERS ||--o{ FINANCIAL_ENTRIES : "records"
```

---

## 2. Políticas de Integridad, Eliminación Lógica y Protección de Datos

1. **Claves y Restricciones:**
   - Identificadores UUID/ULID (`TEXT PRIMARY KEY`) no secuenciales para prevenir enumeración de usuarios, publicaciones y archivos.
   - Restricciones `UNIQUE` en `reactions(user_id, target_type, target_id)`, `poll_votes(poll_id, user_id)`, `community_members(community_id, user_id)`, `accounts(provider, provider_account_id)` y `admin_roles(user_id, role)` para garantizar consistencia y prevenir duplicados.
2. **Eliminación Lógica y Retención:**
   - `users`, `communities`, `posts` y `comments` implementan `deleted_at` para preservar integridad referencial y permitir trazabilidad ante investigaciones de daño grave.
   - Al eliminar una cuenta (`DELETE /api/v1/users/me`): se revocan todas las sesiones, se borran `device_tokens`, se limpian correo/nombre/bio/avatar (`username = 'deleted_' + hash`, `status = 'deleted'`), y se conserva únicamente el registro mínimo de auditoría requerido legalmente.
   - Retención sugerida: `sessions` expiradas limpiables a los 30 días; `ad_events` y `analytics_events` agregables/purgables a los 90 días; `audit_logs` retenidos 24 meses.
3. **Separación de Anonimato:**
   - `posts.author_id` y `comments.author_id` jamás se exponen en DTOs públicos cuando `identity_mode = 'anonymous'`.
   - `ad_events` y `analytics_events` almacenan `user_hash` / `actor_hash` (hash con sal rotativa) y `approx_location_id` (barrio/municipio), nunca coordenadas GPS ni PII.

---

## 3. Índices Estratégicos (Optimización de Lecturas D1)

- `idx_posts_feed_recent`: soporta consultas rápidas de feed filtrando `moderation_status`, `deleted_at` y ordenando por `created_at DESC`.
- `idx_posts_location`: acelera el motor de recomendaciones geográficas y mapa agregado por municipio/barrio/universidad.
- `idx_reports_queue`: soporta colas de moderación comunitaria y global sin full-table scan.
- `idx_ads_serving` e `idx_ad_events_cap`: evalúan vigencia, segmentación aproximada y límite diario de frecuencia por usuario.
