# RUMORA — Documentación de la API REST

**Base URL Local:** `http://localhost:8787`  
**Especificación OpenAPI 3.1 en vivo:** `GET /api/v1/openapi.json`  
**Health Check:** `GET /api/v1/health`

## Autenticación
Todos los endpoints protegidos requieren encabezado:
`Authorization: Bearer <accessToken>`

- `POST /api/v1/auth/google` — Intercambia `idToken` de Google OAuth verificado en servidor por `accessToken` (15m) + `refreshToken` (30d rotativo).
- `POST /api/v1/auth/dev-login` — Solo disponible en `ENVIRONMENT=development|test` (HTTP 403 en producción).
- `POST /api/v1/auth/refresh` — Rota el refresh token y revoca la familia completa si detecta reutilización.
- `POST /api/v1/auth/logout?all=true|false` — Cierra sesión actual o todas.
- `GET /api/v1/auth/me` — Devuelve perfil, roles administrativos reales desde D1 y preferencias.
- `DELETE /api/v1/auth/account` — Eliminación de cuenta y datos personales (Ley 1581).

## Módulos Principales
- **Usuarios y Perfiles:** `PATCH /api/v1/users/me`, `PATCH /api/v1/users/me/preferences`, `GET /api/v1/users/search`, `GET /api/v1/users/:username`, `POST/DELETE /api/v1/users/:id/follow`, `POST/DELETE /api/v1/users/:id/block`, `GET /api/v1/users/me/blocks`.
- **Ubicación Opcional:** `GET /api/v1/locations`, `POST /api/v1/locations/approximate`.
- **Comunidades:** `GET/POST /api/v1/communities`, `GET/PATCH/DELETE /api/v1/communities/:id`, `POST /api/v1/communities/:id/join`, `GET /api/v1/communities/:id/requests`, `POST /api/v1/communities/:id/requests/:userId/review`, `POST /api/v1/communities/:id/invites`, `POST /api/v1/communities/invites/:code/accept`, `POST/DELETE /api/v1/communities/:id/moderators/:userId`, `POST /api/v1/communities/:id/transfer-ownership`, `POST /api/v1/communities/:id/leave`, `POST /api/v1/communities/:id/claim`, `GET /api/v1/communities/:id/members`.
- **Publicaciones y Media:** `GET/POST /api/v1/posts`, `GET/PATCH/DELETE /api/v1/posts/:id`, `POST /api/v1/posts/:id/media`, `GET /api/v1/posts/media/:key`.
- **Comentarios y Reacciones:** `GET/POST /api/v1/posts/:postId/comments`, `PATCH/DELETE /api/v1/comments/:id`, `POST/DELETE /api/v1/reactions`.
- **Encuestas:** `GET /api/v1/polls/:id`, `POST /api/v1/polls/:id/vote`, `POST /api/v1/polls/:id/close`.
- **Feed, Tendencias, Mapa y Búsqueda:** `GET /api/v1/feed?tab=top|new|following&period=day|week|all`, `GET /api/v1/trends?scope=general|municipality|sector|university`, `GET /api/v1/map/activity`, `GET /api/v1/search?q=...`.
- **Notificaciones:** `GET /api/v1/notifications`, `POST /api/v1/notifications/:id/read`, `POST /api/v1/notifications/read-all`, `POST/DELETE /api/v1/notifications/device-tokens`.
- **Moderación Híbrida:** `POST /api/v1/moderation/reports`, `GET /api/v1/moderation/community/:id/queue`, `GET /api/v1/moderation/global/queue`, `POST /api/v1/moderation/reports/:id/resolve`, `GET/POST /api/v1/moderation/appeals`, `POST /api/v1/moderation/appeals/:id/review`, `POST /api/v1/moderation/investigate-anonymous`.
- **Publicidad Local:** `POST /api/v1/ads/advertisers`, `GET /api/v1/ads/advertisers/mine`, `POST /api/v1/ads/advertisers/:id/review`, `GET/POST /api/v1/ads/campaigns`, `PATCH /api/v1/ads/campaigns/:id/status`, `POST /api/v1/ads/campaigns/:id/events`.
- **Finanzas:** `GET/POST /api/v1/finance/entries`, `GET /api/v1/finance/summary`.
- **Administración:** `POST /api/v1/admin/bootstrap`, `GET /api/v1/admin/dashboard`, `GET /api/v1/admin/users`, `POST /api/v1/admin/roles`, `GET /api/v1/admin/audit-logs`, `GET/PATCH /api/v1/admin/config`, `GET /api/v1/admin/quota`.
