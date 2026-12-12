# RUMORA — Informe Final de Cumplimiento (FASE 25)

> **Histórico:** este informe describe la arquitectura Cloudflare anterior.
> Fue supersedido por la migración Firebase y no certifica el estado actual ni
> el despliegue de producción. Consulta [PROJECT_STATUS.md](../PROJECT_STATUS.md)
> y [TEST_REPORT.md](../TEST_REPORT.md) para el estado vigente.

**Fecha:** 2026-12-08  
**Presupuesto ejercido:** `0 COP` (ningún servicio de pago contratado ni facturación automática habilitada)

---

## 1. Matriz Final de Cumplimiento

| Funcionalidad | Implementación | Pruebas | Estado |
|---|---|---|---|
| **Google Login** | `backend/src/modules/auth/auth.routes.ts` (tokeninfo + JWT + refresh rotativo + reuse detection) + `LoginScreen` (`google_sign_in`) | `integration-and-security.test.ts` (rotación, reuso, prod bloquea dev-login) | `PROBADA` *(requiere Client IDs OAuth de Google Cloud para login en producción)* |
| **Perfiles** | `users.routes.ts` + `ProfileScreen` + `EditProfileScreen` + `InitialSetupScreen` | `integration-and-security.test.ts` + `flutter analyze` | `APROBADA` |
| **Ubicación** | `locations.routes.ts` + 43 ubicaciones Bucaramanga/Metro/UIS + `LocationSelectionScreen` (GPS opcional, sin guardar coordenadas) | `integration-and-security.test.ts` (`/locations/approximate` -> Cabecera) | `APROBADA` |
| **Publicaciones** | `posts.routes.ts` (9 tipos, tags, R2 EXIF strip, antispam) + `CreatePostScreen` + `PostDetailScreen` | `unit.test.ts` + `integration-and-security.test.ts` + `widget_test.dart` | `APROBADA` |
| **Anonimato** | `shared/anonymity.ts` (`Anónimo #XXXX` por HMAC+postId; cero fuga en posts, comentarios, búsqueda, perfil y cola comunitaria) | `integration-and-security.test.ts` + `widget_test.dart` | `APROBADA` |
| **Comentarios** | `comments.routes.ts` (hilos, edición, borrado lógico, bloqueos, identidad mixta) + `PostDetailScreen` + `CommentsScreen` | `integration-and-security.test.ts` | `APROBADA` |
| **Reacciones** | `reactions.routes.ts` (deduplicadas `UNIQUE`, contadores consistentes) + `RumoraPostCard` | `integration-and-security.test.ts` | `APROBADA` |
| **Comunidades** | `communities.routes.ts` (creadas por usuarios, pública/privada, libre/solicitud, mods, transferencia, abandono) + 3 pantallas | `integration-and-security.test.ts` (privada 403 -> solicitud -> aprobación -> 200) | `APROBADA` |
| **Encuestas** | `polls.routes.ts` + `PollsScreen` + `RumoraPollWidget` | `integration-and-security.test.ts` + `widget_test.dart` | `APROBADA` |
| **Feed** | `feed.routes.ts` (Top/Nuevo/Siguiendo + Día/Semana/Todo + paginación + ads cada 8–12) + `FeedScreen` | `integration-and-security.test.ts` | `APROBADA` |
| **Recomendaciones** | `recommendations.service.ts` (geo + tema + popularidad log + actualidad + diversidad + razón legible) | `unit.test.ts` (cambio por barrio/UIS y penalización de diversidad) | `APROBADA` |
| **Tendencias** | `trends.routes.ts` (general/municipio/sector/universidad + velocidad + anti-manipulación) + `TrendsScreen` | `integration-and-security.test.ts` | `APROBADA` |
| **Mapa** | `map.routes.ts` (k-anonimato `k>=3`, sin coords de usuario) + `MapScreen` (`flutter_map` + OSM) | `integration-and-security.test.ts` (suprimido <3, visible >=3) | `APROBADA` |
| **Notificaciones** | `notifications.service.ts` + `shared/fcm.ts` (FCM HTTP v1) + `NotificationsScreen` + `SettingsScreen` | `integration-and-security.test.ts` (preferencia silenciada respetada) | `PROBADA` *(requiere proyecto Firebase Spark para push en dispositivo físico)* |
| **Moderación** | `moderation.routes.ts` + `shared/riskAnalyzer.ts` (contextual, no censura jerga/humor) + apelaciones + `ReportsScreen` | `unit.test.ts` + `integration-and-security.test.ts` | `APROBADA` |
| **Administración** | `admin.routes.ts` (bootstrap único `miguelitodiaz169` + RBAC en D1 + auditoría) + SPA `admin/` + `AdminScreen` | `integration-and-security.test.ts` + `admin` build + `widget_test.dart` | `APROBADA` |
| **Estadísticas** | `GET /api/v1/admin/dashboard` (DAU/WAU/MAU, D1/D7/D30, posts/comentarios/ads/zonas agregadas) + `admin/` | `integration-and-security.test.ts` + `admin` build | `APROBADA` |
| **Publicidad** | `advertising.routes.ts` + `feed.routes.ts` + `AdvertiserScreen` + `AdCampaignsScreen` + `RumoraAdCard` (sin PII) | `integration-and-security.test.ts` + `widget_test.dart` | `APROBADA` |
| **Balance** | `finance.routes.ts` (`estimated/invoiced/collected`, gastos incl. `labor_development`, caja, ARPU, equilibrio) + `admin/` | `integration-and-security.test.ts` | `APROBADA` |
| **Seguridad** | `SECURITY.md`, `docs/security/*`, SQL parametrizado, Zod, magic bytes + EXIF strip, rate limiting, Ley 1581 | `unit.test.ts` + `integration-and-security.test.ts` | `APROBADA` *(borradores legales requieren revisión jurídica profesional)* |
| **Android** | `mobile/android/` configurado (`AndroidManifest.xml`, permisos opcionales, `co.rumora.rumora`) | `flutter test` 5/5 + `app-debug.apk` (154 MB) + `app-release.apk` (55.0 MB) + `app-release.aab` (52 MB) verificados | `PROBADA` *(requiere keystore propio para firma de Play Store)* |
| **iOS** | `mobile/ios/` configurado (`Info.plist`, permisos, `Runner.xcodeproj`) + CI `.github/workflows/ci.yml` (`macos-latest`) | Pruebas Dart compartidas 5/5 PASS; compilación Xcode no ejecutable en Linux | `BLOQUEADA` *(requiere runner macOS/Xcode o push a GitHub Actions `macos-latest`)* |
| **Despliegue** | `wrangler.toml`, migraciones D1, `admin/` build Cloudflare Pages, `DEPLOYMENT.md`, `.github/workflows/ci.yml` | Migraciones locales Wrangler D1 `✅` + `admin` build `✅` | `BLOQUEADA` *(requiere cuentas/credenciales de producción del propietario)* |

---

## 2. Intervenciones Humanas Pendientes para Lanzamiento Real

1. **Cloudflare (`wrangler login`):** Crear base D1 remota, configurar secretos (`JWT_SECRET`, `ANON_SALT`, `ANALYTICS_SALT`, `GOOGLE_CLIENT_IDS`, `ADMIN_BOOTSTRAP_SECRET`) y decidir si activar R2 (exige tarjeta en archivo aunque tenga 10 GB gratis; por defecto en producción está en `disabled`).
2. **Google Cloud & Firebase Spark (0 COP):** Crear Client IDs OAuth (Web, Android SHA-1, iOS Bundle ID) y descargar `google-services.json` / `GoogleService-Info.plist` + Service Account FCM.
3. **Compilación iOS en macOS:** Ejecutar el workflow `.github/workflows/ci.yml` en GitHub Actions (`macos-latest`) o Codemagic (500 min/mes gratis) para validar compilación iOS y generar `.ipa` firmado con cuenta Apple Developer (\$99/año).
4. **Firma y publicación Android:** Crear keystore `.jks` de producción y cuenta Google Play Console (\$25 pago único) cuando se decida publicar en Play Store (mientras tanto el APK puede distribuirse localmente a 0 COP).
5. **Revisión jurídica:** Hacer revisar `docs/security/*` por abogado colombiano antes del crecimiento masivo.
