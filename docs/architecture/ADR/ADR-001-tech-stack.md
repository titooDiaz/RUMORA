# ADR-001: Stack Tecnológico Multiplataforma y Presupuesto 0 COP

- **Estado:** Aceptada
- **Fecha:** 2026-12-08

## Contexto
RUMORA debe funcionar en Android e iOS desde una sola base de código, operar sobre infraestructura Cloudflare con presupuesto inicial de 0 COP y soportar crecimiento futuro desde Bucaramanga hacia otras ciudades.

## Decisión
1. **Móvil:** Flutter + Dart + Material 3 + Riverpod + GoRouter + Dio + `flutter_secure_storage`.
2. **Backend:** Cloudflare Workers + TypeScript + Hono + Zod (monolito modular).
3. **Base de datos:** Cloudflare D1 (SQLite compatible) con migraciones SQL versionadas.
4. **Archivos:** Cloudflare R2 detrás de adaptador con modo seguro `disabled` y cuotas duras internas.
5. **Admin Web:** React + TypeScript + Vite desplegable en Cloudflare Pages.
6. **Mapas:** MapLibre + OpenFreeMap (datos OpenStreetMap, sin API key ni tarifas).
7. **Push:** Firebase Cloud Messaging (Plan Spark gratuito).

## Consecuencias
- Un único equipo mantiene Android e iOS con paridad real.
- Hono mantiene el bundle ligero y el tiempo de CPU del Worker muy bajo (<10 ms free tier).
- Se requiere documentar la limitación de compilación iOS en Linux (mitigada con CI macOS) y el requisito de método de pago para activar R2 en producción.
