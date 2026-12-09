# RUMORA — Estado del Proyecto (`PROJECT_STATUS.md`)

**Última actualización:** 2026-12-08  
**Última fase aprobada:** FASE 25 (Auditoría Final con bloqueos externos documentados transparentemente)  
**Siguiente acción humana requerida:** Configurar credenciales externas de producción (Cloudflare account, Google OAuth Client IDs, Firebase Spark FCM, keystore Android release, runner macOS para iOS).

---

## Estado Detallado por Fase

| Fase | Nombre | Estado | Evidencia / Nota |
|---|---|---|---|
| 0 | Auditoría del entorno | `APROBADA` | [ENVIRONMENT_AUDIT.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/docs/ENVIRONMENT_AUDIT.md) + Flutter 3.50.2 instalado |
| 0.5 | Validación multiplataforma | `APROBADA` | [PLATFORM_COMPATIBILITY.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/PLATFORM_COMPATIBILITY.md) |
| 1 | Especificación y arquitectura | `APROBADA` | [ARCHITECTURE.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/ARCHITECTURE.md), [MODULES.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/docs/architecture/MODULES.md), ADRs 001–004 |
| 1.5 | Configuración Flutter | `APROBADA` | `mobile/` creado con Android + iOS, tema RUMORA, Riverpod, GoRouter, `flutter analyze` 0 errores |
| 2 | Modelo de datos (D1 SQLite) | `APROBADA` | `0001_initial_schema.sql` (34 tablas), `0002_seed_bucaramanga_locations.sql` (43 ubicaciones), Wrangler D1 local `✅` |
| 3 | Backend (Cloudflare Workers + TS) | `APROBADA` | `backend/src/` (17 módulos), OpenAPI 3.1, `tsc --noEmit` 0 errores, Vitest 13/13 PASS |
| 4 | Autenticación Google | `PROBADA` | Verificación server-side, sesiones rotativas + reuse detection, bloqueo prod dev-login; falta conectar Client IDs reales en consola Google |
| 5 | Perfiles | `APROBADA` | Backend + `ProfileScreen` + `EditProfileScreen` + `InitialSetupScreen` |
| 6 | Ubicación opcional | `APROBADA` | Manual + GPS aproximado sin guardar coordenadas; 100% usable sin GPS |
| 7 | Publicaciones | `APROBADA` | 9 tipos, 3 identidades, anonimato estricto, tags, R2 + EXIF strip |
| 8 | Comentarios y reacciones | `APROBADA` | Hilos anidados, edición/eliminación, reacciones deduplicadas, bloqueos |
| 9 | Comunidades | `APROBADA` | Creadas por usuarios, pública/privada, libre/solicitud, moderadores, transferencia y comunidades abandonadas |
| 10 | Feed | `APROBADA` | Top/Nuevo/Siguiendo + Día/Semana/Todo + paginación + anuncios discretos |
| 11 | Encuestas | `APROBADA` | Voto único/modificable, cierre, porcentajes reales desde DB |
| 12 | Recomendaciones geográficas | `APROBADA` | Motor determinista equilibrado + diversidad + explicación legible |
| 13 | Tendencias | `APROBADA` | General, municipio, sector, universidad + velocidad + anti-manipulación |
| 14 | Mapa de actividad local | `APROBADA` | OpenStreetMap (`flutter_map`) + k-anonimato (`k>=3`) + cero coordenadas de usuario |
| 15 | Notificaciones (FCM) | `PROBADA` | FCM HTTP v1 + preferencias + antiduplicados + bandeja; requiere proyecto Firebase Spark para push real en dispositivos |
| 16 | Moderación híbrida | `APROBADA` | Detector contextual de daño, colas comunitaria (anónima) y global, sanciones y apelaciones |
| 17 | Panel administrativo | `APROBADA` | Bootstrap único `miguelitodiaz169`, RBAC en D1, Dashboard DAU/WAU/MAU + retención, SPA React compilada y vista móvil |
| 18 | Publicidad local | `APROBADA` | Anunciantes, campañas, aprobación, inyección cada 8–12 posts, impresiones/clics sin PII |
| 19 | Sistema financiero | `APROBADA` | Ingresos `estimated/invoiced/collected`, gastos incl. `labor_development`, balance, ARPU y punto de equilibrio |
| 20 | Diseño completo (25 pantallas) | `APROBADA` | Todas las 25 pantallas conectadas a la API real con estados carga/vacío/error/éxito |
| 20.5 | Auditoría de paridad Android/iOS | `PROBADA` | Matriz en `PLATFORM_COMPATIBILITY.md`; pendiente verificación de compilación iOS en runner macOS |
| 21 | Seguridad y privacidad (Ley 1581) | `APROBADA` | [SECURITY.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/SECURITY.md) + borradores legales (requieren revisión jurídica profesional) |
| 22 | Optimización y control de recursos | `APROBADA` | [COST_CONTROL.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/COST_CONTROL.md) + módulo `quota` + límites 500 KB imágenes |
| 23 | Pruebas integrales | `APROBADA` | [TEST_REPORT.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/TEST_REPORT.md) (Backend 13/13, Flutter 5/5, Admin build PASS) |
| 24 | Despliegue | `BLOQUEADA` | Preparado 100% (`DEPLOYMENT.md`, `wrangler.toml`, CI); requiere credenciales Cloudflare/Google/Firebase del propietario |
| 24.5 | Compilación multiplataforma | `PROBADA` | Android `app-debug.apk` y `app-release.aab` generados localmente; iOS `.ipa` bloqueado localmente por SO Linux (CI `macos-latest` listo) |
| 25 | Auditoría final | `APROBADA` | [FINAL_AUDIT.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/docs/FINAL_AUDIT.md) |
