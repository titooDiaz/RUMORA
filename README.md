# RUMORA

**Descubre lo que está pasando cerca de ti.**

RUMORA es una red social local multiplataforma (Android e iOS con Flutter, backend en Cloudflare Workers + D1 + R2, y panel administrativo en React + TypeScript) diseñada para operar con **presupuesto inicial de 0 COP**, iniciando en **Bucaramanga y su Área Metropolitana** (Floridablanca, Girón, Piedecuesta y comunidad estratégica UIS) y preparada para escalar a otras ciudades.

---

## Estructura del Repositorio

- [mobile/](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/mobile) — Aplicación móvil multiplataforma Flutter (Android e iOS) con 25 pantallas conectadas a la API real.
- [backend/](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/backend) — Monolito modular en Cloudflare Workers (TypeScript + Hono + Zod + D1 + R2) y migraciones SQL versionadas.
- [admin/](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/admin) — Panel administrativo web (React + TypeScript + Vite) para Cloudflare Pages.
- [docs/](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/docs) — Auditoría del entorno, ADRs, módulos y borradores jurídicos (Ley 1581).
- [.github/workflows/ci.yml](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/.github/workflows/ci.yml) — CI automatizado para Backend, Admin, Android e iOS (`macos-latest`).

## Documentación Clave

1. [ARCHITECTURE.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/ARCHITECTURE.md) — Arquitectura y decisiones técnicas.
2. [DATABASE_SCHEMA.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/DATABASE_SCHEMA.md) — Modelo de datos (34 tablas) y diagrama ER.
3. [API_DOCUMENTATION.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/API_DOCUMENTATION.md) — Referencia de endpoints REST y OpenAPI 3.1.
4. [SECURITY.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/SECURITY.md) — Controles de seguridad, anonimato y marco normativo colombiano.
5. [COST_CONTROL.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/COST_CONTROL.md) — Cuotas gratuitas verificadas y protección de presupuesto 0 COP.
6. [PLATFORM_COMPATIBILITY.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/PLATFORM_COMPATIBILITY.md) — Estrategia Android/iOS y CI macOS.
7. [DEPLOYMENT.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/DEPLOYMENT.md) — Manual de instalación, administración y despliegue.
8. [PROJECT_STATUS.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/PROJECT_STATUS.md) — Estado real por fase.
9. [REQUIREMENTS_TRACEABILITY.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/REQUIREMENTS_TRACEABILITY.md) — Matriz de trazabilidad de requisitos.
10. [TEST_REPORT.md](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/TEST_REPORT.md) — Evidencia de pruebas ejecutadas.

## Verificación Rápida

```bash
bash scripts/verify_all.sh
```
