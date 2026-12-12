# RUMORA

**Descubre lo que está pasando cerca de ti.**

RUMORA es una red social local multiplataforma con aplicaciones Android/iOS en Flutter, API en Firebase Cloud Functions, datos en Cloud Firestore, medios en Cloud Storage y panel web en Firebase Hosting. Inicia en **Bucaramanga y su Área Metropolitana** (Floridablanca, Girón, Piedecuesta y comunidad estratégica UIS) y está preparada para escalar a otras ciudades. El despliegue de Cloud Functions requiere el plan Blaze; consulta [DEPLOYMENT.md](./DEPLOYMENT.md) antes de publicar.

---

## Estructura del Repositorio

- [mobile/](./mobile) — Aplicación móvil multiplataforma Flutter para Android e iOS.
- [backend/](./backend) — API Hono desplegada como Firebase Cloud Function, con Firebase Admin, Firestore y Cloud Storage.
- [admin/](./admin) — Panel administrativo React + TypeScript + Vite, servido por Firebase Hosting.
- [docs/](./docs) — Auditoría del entorno, ADRs, módulos y borradores jurídicos (Ley 1581).
- [.github/workflows/ci.yml](./.github/workflows/ci.yml) — CI automatizado para Backend, Admin y aplicaciones móviles cuando están disponibles sus configuraciones Firebase.

## Documentación Clave

1. [ARCHITECTURE.md](./ARCHITECTURE.md) — Arquitectura y decisiones técnicas.
2. [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) — Modelo de datos documentado.
3. [API_DOCUMENTATION.md](./API_DOCUMENTATION.md) — Referencia de endpoints REST.
4. [SECURITY.md](./SECURITY.md) — Controles de seguridad y marco normativo colombiano.
5. [COST_CONTROL.md](./COST_CONTROL.md) — Consideraciones de facturación y control de costos.
6. [PLATFORM_COMPATIBILITY.md](./PLATFORM_COMPATIBILITY.md) — Estrategia Android/iOS y CI macOS.
7. [DEPLOYMENT.md](./DEPLOYMENT.md) — Preparación, configuración y despliegue Firebase.
8. [PROJECT_STATUS.md](./PROJECT_STATUS.md) — Estado del proyecto.
9. [REQUIREMENTS_TRACEABILITY.md](./REQUIREMENTS_TRACEABILITY.md) — Matriz de trazabilidad de requisitos.
10. [TEST_REPORT.md](./TEST_REPORT.md) — Evidencia de pruebas ejecutadas.

## Verificación Rápida

```bash
bash scripts/verify_all.sh
```
