# RUMORA — Changelog

## [0.1.0] - 2026-12-08

### Added
- **FASE 0 & 0.5:** Auditoría real del entorno (`docs/ENVIRONMENT_AUDIT.md`), instalación de Flutter SDK 3.50.2 estable y estrategia multiplataforma Android/iOS (`PLATFORM_COMPATIBILITY.md`).
- **FASE 1:** Arquitectura modular (`ARCHITECTURE.md`), mapa de módulos (`docs/architecture/MODULES.md`), ADRs 001–004 y verificación de cuotas gratuitas (`COST_CONTROL.md`).
- **FASE 2:** Esquema completo Cloudflare D1 SQLite con 34 tablas (`0001_initial_schema.sql`), semilla de 43 ubicaciones del Área Metropolitana de Bucaramanga y universidades incluyendo UIS (`0002_seed_bucaramanga_locations.sql`) y `DATABASE_SCHEMA.md`.
- **FASE 3–19, 21, 22 (Backend):** Monolito modular en Cloudflare Workers + TypeScript + Hono + Zod (`backend/src/`) con 17 módulos completos, OpenAPI 3.1, pruebas unitarias/integración/seguridad (13/13 PASS) y migraciones verificadas con Wrangler D1 local.
- **FASE 17–19 (Admin Web):** Panel administrativo React + TypeScript + Vite (`admin/`) listo para Cloudflare Pages y compilado para producción.
- **FASE 1.5, 4–16, 18, 20, 20.5 (Mobile):** Aplicación Flutter multiplataforma (`mobile/`) para Android e iOS con identidad visual RUMORA y las 25 pantallas conectadas a la API real, permisos nativos configurados (`AndroidManifest.xml` e `Info.plist`) y pruebas unitarias/widget (5/5 PASS).
- **FASE 21 & 24:** Documentación de seguridad y borradores Ley 1581 (`SECURITY.md`, `docs/security/*`), manual de instalación/despliegue (`DEPLOYMENT.md`), `API_DOCUMENTATION.md`, `TEST_REPORT.md` y CI GitHub Actions (`.github/workflows/ci.yml` con jobs Linux + macOS iOS).
