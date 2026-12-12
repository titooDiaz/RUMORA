# RUMORA — Matriz de Trazabilidad de Requisitos (`REQUIREMENTS_TRACEABILITY.md`)

**Última actualización:** 2026-12-08

> La infraestructura Cloudflare descrita en la matriz original fue sustituida
> por Firebase. La migración no conserva datos anteriores; consulta
> [PROJECT_STATUS.md](./PROJECT_STATUS.md) para el estado y los bloqueos actuales.

| ID | Requisito Original | Fase | Implementación | Prueba / Verificación | Estado |
|---|---|---|---|---|---|
| REQ-01 | Ubicación opcional con selección manual (sin GPS obligatorio) | 6 | `backend/src/modules/locations/locations.routes.ts`, `mobile/lib/features/location/` | `backend/tests/integration-and-security.test.ts` + `flutter analyze` | `PROBADA` |
| REQ-02 | Granularidad por barrio o sector (Bucaramanga + Área Metro + UIS) | 2, 6 | `backend/migrations/0002_seed_bucaramanga_locations.sql` (43 ubicaciones) | SQLite vacía + Wrangler D1 + test `/locations/approximate` | `APROBADA` |
| REQ-03 | Ranking equilibrado (no favorece solo nuevos, antiguos o grandes cuentas) | 10, 12 | `backend/src/modules/recommendations/recommendations.service.ts` | `backend/tests/unit.test.ts` (diversity penalty + geo shift) | `APROBADA` |
| REQ-04 | Comunidades creadas por usuarios con reglas abiertas | 9 | `backend/src/modules/communities/communities.routes.ts`, `mobile/lib/features/communities/` | `backend/tests/integration-and-security.test.ts` + `flutter analyze` | `PROBADA` |
| REQ-05 | Comunidades públicas y privadas (visibilidad doble) | 9 | `canViewCommunityContent()`, filtro en `/posts`, `/feed`, `/search` | `backend/tests/integration-and-security.test.ts` (403 no miembro) | `APROBADA` |
| REQ-06 | Membresía libre y mediante solicitud/aprobación | 9 | `POST /communities/:id/join`, `/requests`, `/review`, `CommunityDetailScreen` | `backend/tests/integration-and-security.test.ts` | `APROBADA` |
| REQ-07 | Moderación híbrida (reportes, mod comunitario, mod global, detector contextual, revisión humana, apelaciones) | 16 | `backend/src/modules/moderation/moderation.routes.ts`, `shared/riskAnalyzer.ts`, `ReportsScreen`, `admin/` | `backend/tests/unit.test.ts` + `integration-and-security.test.ts` | `APROBADA` |
| REQ-08 | Identidad mixta (pública, seudónimo, anónima real con asociación interna protegida) | 7, 8 | `shared/anonymity.ts`, `posts.routes.ts`, `comments.routes.ts`, `CreatePostScreen` | `integration-and-security.test.ts` + `mobile/test/widget_test.dart` | `APROBADA` |
| REQ-09 | Moderación estricta del daño sin censurar humor/opiniones/chismes/lenguaje coloquial | 16 | `shared/riskAnalyzer.ts` | `backend/tests/unit.test.ts` | `APROBADA` |
| REQ-10 | Administración por administradores autorizados + bootstrap seguro `miguelitodiaz169` | 17 | `admin.routes.ts`, `admin/` SPA, `AdminScreen` | `integration-and-security.test.ts` + `widget_test.dart` | `APROBADA` |
| REQ-11 | Analítica agregada (DAU/WAU/MAU, D1/D7/D30, sin vigilancia individual) | 17 | `GET /api/v1/admin/dashboard`, `admin/src/App.tsx`, `AdminScreen` | `integration-and-security.test.ts` + `admin` build | `APROBADA` |
| REQ-12 | Persistencia Firebase Firestore; los datos anteriores se descartan | Migración Firebase | `backend/src/firebase-store.ts`, `firestore.rules`, `firestore.indexes.json` | Typecheck, tests Firebase y despliegue pendiente | `IMPLEMENTADA EN CÓDIGO` |
| REQ-13 | Infraestructura Firebase (Functions + Firestore + Storage + Hosting); no se garantiza 0 COP | Migración Firebase | `firebase.json`, `backend/src/index.ts`, `COST_CONTROL.md` | Build local; despliegue bloqueado por configuración/facturación del propietario | `BLOQUEADA` |
| REQ-14 | Notificaciones personalizables (FCM Android/iOS + preferencias + antiduplicados) | 15 | `notifications.service.ts`, `shared/fcm.ts`, `NotificationsScreen`, `SettingsScreen` | `integration-and-security.test.ts` (requiere credenciales Firebase para push real en dispositivo) | `PROBADA` |
| REQ-15 | Lanzamiento abierto (sin invitación obligatoria ni correo UIS) | 4 | `auth.routes.ts`, `LoginScreen` | `integration-and-security.test.ts` | `APROBADA` |
| REQ-16 | Monetización por publicidad de negocios locales discreta cada 8–12 posts sin PII | 18 | `advertising.routes.ts`, `feed.routes.ts`, `admin/`, `AdvertiserScreen`, `AdCampaignsScreen`, `RumoraAdCard` | `integration-and-security.test.ts` + `widget_test.dart` | `APROBADA` |
| REQ-17 | Sistema financiero con ingresos estimados/facturados/cobrados y gastos incl. mano de obra | 19 | `finance.routes.ts`, `admin/src/App.tsx`, `AdminScreen` | `integration-and-security.test.ts` | `APROBADA` |
| REQ-18 | Encuestas con opciones, voto modificable, cierre y porcentajes reales en DB | 11 | `polls.routes.ts`, `PollsScreen`, `RumoraPollWidget` | `integration-and-security.test.ts` + `widget_test.dart` | `APROBADA` |
| REQ-19 | Tendencias (general, municipio, sector, universidad) con anti-manipulación y caducidad | 13 | `trends.routes.ts`, `TrendsScreen` | `integration-and-security.test.ts` | `APROBADA` |
| REQ-20 | Mapa de actividad local con OSM/OpenFreeMap y k-anonimato (`k >= 3`) | 14 | `map.routes.ts`, `MapScreen` | `integration-and-security.test.ts` | `APROBADA` |
| REQ-21 | Identidad visual minimalista RUMORA (`#28C9B9`, `#B8F5E9`, `#F7FAFA`, barra inferior 5 secciones + botón circular turquesa) | 1.5, 20 | `rumora_theme.dart`, `router.dart` + 25 pantallas conectadas | `flutter analyze` + `flutter test` (5/5 PASS) | `APROBADA` |
| REQ-22 | Multiplataforma Android e iOS desde una sola base Flutter | 0.5, 1.5, 20.5, 24.5 | `mobile/` (`android/` + `ios/` + `.github/workflows/ci.yml`) | Android build en curso; iOS configurado + CI macOS (bloqueado localmente por SO Linux) | `EN PROGRESO` |
| REQ-23 | Protección de datos Ley 1581 de 2012 (políticas, eliminación de cuenta, EXIF strip) | 21 | `SECURITY.md`, `docs/security/*`, `DELETE /auth/account`, `shared/media.ts`, `PrivacyScreen` | `unit.test.ts` + `integration-and-security.test.ts` | `APROBADA` |
