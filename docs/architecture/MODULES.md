# RUMORA — Mapa de Módulos y Dependencias (FASE 1)

## 1. Módulos del Backend (`backend/src/modules/`)

| Módulo | Responsabilidad | Tablas Principales | Depende de |
|---|---|---|---|
| `auth` | Google OAuth verification, emisión JWT, rotación refresh tokens, logout, borrado de cuenta | `users`, `accounts`, `sessions`, `audit_logs` | `shared/crypto`, `shared/jwt` |
| `users` | Perfiles, username, avatar, bio, privacidad, búsqueda de usuarios, bloqueos, seguimientos | `users`, `user_preferences`, `user_blocks`, `follows` | `auth`, `locations`, `media` |
| `locations` | Catálogo jerárquico (depto/municipio/barrio/sector/universidad), mapeo GPS aproximado | `locations` | `shared/cache` |
| `communities` | CRUD comunidades, pública/privada, libre/solicitud, reglas, roles, solicitudes, invitaciones, transferencia | `communities`, `community_members`, `community_roles`, `community_join_requests`, `community_invites` | `auth`, `users`, `locations`, `notifications` |
| `posts` | 9 tipos de publicación, identidad mixta, anonimato estricto, etiquetas, adjuntos, anti-spam | `posts`, `post_media`, `tags`, `post_tags` | `auth`, `communities`, `locations`, `moderation`, `quota` |
| `comments` | Comentarios y respuestas anidadas, edición, eliminación lógica, identidad mixta | `comments`, `posts` | `auth`, `posts`, `users`, `notifications`, `moderation` |
| `reactions` | Reacciones deduplicadas en posts y comentarios, contadores atómicos | `reactions`, `posts`, `comments` | `auth`, `posts`, `comments`, `notifications` |
| `polls` | Encuestas adjuntas, opciones, votos únicos/modificables, cierre, porcentajes | `polls`, `poll_options`, `poll_votes` | `auth`, `posts` |
| `feed` | Pestañas Top / Nuevo / Siguiendo, filtros Día/Semana/Todo, inyección discreta de anuncios | `posts`, `follows`, `community_members`, `advertisements` | `recommendations`, `advertising`, `users` |
| `recommendations` | Motor determinista equilibrado (geo, tema, actualidad, diversidad, explicación, fallback) | `posts`, `user_preferences`, `locations`, `follows` | `locations`, `users` |
| `trends` | Tendencias globales, municipales, por sector y universitarias, velocidad, anti-manipulación | `posts`, `tags`, `post_tags`, `reactions`, `comments` | `locations` |
| `map` | Actividad agregada por sector/universidad/comunidad con umbral de k-anonimato | `locations`, `posts`, `communities` | `locations`, `trends` |
| `notifications` | Registro FCM tokens, preferencias personalizables, envío HTTP v1, bandeja in-app, antiduplicados | `notifications`, `device_tokens`, `user_preferences` | `auth`, `shared/fcm` |
| `moderation` | Reportes, clasificador contextual de daño (sin censura burda), colas comunitaria y global, sanciones, apelaciones | `reports`, `moderation_actions`, `appeals`, `audit_logs` | `auth`, `posts`, `comments`, `communities`, `users` |
| `advertising` | Anunciantes locales, perfiles comerciales, campañas, aprobación, segmentación aproximada, impresiones/clics | `advertisers`, `advertisements`, `ad_events` | `auth`, `locations`, `quota` |
| `finance` | Libro financiero (ingresos estimados/facturados/cobrados, gastos incl. mano de obra, balance, punto de equilibrio) | `financial_entries` | `auth`, `admin`, `analytics` |
| `analytics` | Estadísticas agregadas (DAU/WAU/MAU, retención D1/D7/D30, actividad agregada por zona) | `analytics_events`, `users`, `posts`, `comments`, `reactions`, `ad_events` | `admin` |
| `admin` | Bootstrap seguro (`miguelitodiaz169`), RBAC, dashboard, gestión integral, auditoría | `admin_roles`, `audit_logs`, todas las vistas agregadas | `analytics`, `moderation`, `advertising`, `finance`, `quota` |
| `search` | Búsqueda global respetando visibilidad de comunidades privadas y bloqueos | `users`, `communities`, `posts`, `tags`, `locations` | `communities`, `users` |
| `quota` | Presupuesto operativo interno (requests, D1, R2), alertas y degradación controlada | `quota_usage` | `shared/db` |

## 2. Módulos del Cliente Móvil (`mobile/lib/features/`)

Cada feature sigue una estructura interna limpia (`data/`, `domain/`, `presentation/`):
- `auth`, `profile`, `location`, `feed`, `posts`, `comments`, `reactions`, `communities`, `polls`, `recommendations`, `trends`, `map`, `notifications`, `moderation`, `advertising`, `search`, `admin`, `settings`.

## 3. Módulos del Panel Administrativo (`admin/src/`)

- `auth/` (Login Google / Dev + verificación rol admin + bootstrap inicial)
- `dashboard/` (KPIs DAU/WAU/MAU, retención D1/D7/D30, alertas de cuota)
- `users/` (Lista agregada, suspensiones, asignación de roles)
- `communities/` (Supervisión de comunidades y comunidades abandonadas)
- `moderation/` (Cola global de reportes, sanciones, apelaciones, investigación auditada)
- `advertising/` (Aprobación de anunciantes y campañas, métricas CTR/impresiones)
- `finance/` (Registro de ingresos/gastos, balance, punto de equilibrio, proyecciones)
- `audit/` (Registro inmutable de acciones administrativas y de seguridad)
