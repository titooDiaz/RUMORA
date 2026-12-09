# Guía de Contribución — RUMORA

## Flujo de Trabajo
1. Trabaja en commits pequeños, claros y verificables.
2. Nunca subas secretos (`.env`, `.dev.vars`, `google-services.json`, `GoogleService-Info.plist`, keystores `.jks`).
3. Ejecuta las verificaciones antes de cada commit:
   - Backend: `npm --prefix backend run typecheck && npm --prefix backend test`
   - Admin: `npm --prefix admin run build`
   - Móvil: `cd mobile && flutter analyze && flutter test`
4. Actualiza `PROJECT_STATUS.md`, `REQUIREMENTS_TRACEABILITY.md` y `CHANGELOG.md` al completar cada fase.
