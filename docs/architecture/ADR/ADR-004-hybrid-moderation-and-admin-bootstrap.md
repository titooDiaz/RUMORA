# ADR-004: Moderación Híbrida Contextual y Bootstrap Administrativo Seguro

- **Estado:** Aceptada
- **Fecha:** 2026-12-08

## Contexto
RUMORA permite humor, chismes generales, confesiones y lenguaje coloquial colombiano sin censura burda, pero exige intervención estricta ante amenazas, acoso dirigido, doxxing, extorsión, imágenes íntimas no consentidas o contenido ilegal. Adicionalmente, la cuenta administrativa esperada es `miguelitodiaz169`, pero nunca debe concederse privilegio administrativo por simple coincidencia de username en el cliente.

## Decisión
1. **Análisis contextual de riesgo (no lista de groserías):**
   - El analizador automático evalúa patrones de daño real: exposición de datos personales (números de teléfono colombianos, cédulas, direcciones exactas + nombres), amenazas explícitas de violencia/extorsión, spam repetitivo (ráfagas en ventana corta).
   - Un puntaje alto **no elimina silenciosamente opiniones polémicas**; marca el contenido para revisión humana prioritaria (`needs_review`) o bloquea únicamente publicaciones con riesgo crítico evidente (p. ej. doxxing o spam automatizado), dejando siempre mecanismo de apelación.
2. **Moderación en dos niveles:**
   - Moderadores comunitarios gestionan reportes dentro de su comunidad (ocultar/eliminar publicación en la comunidad, expulsar miembro) sin ver identidades anónimas.
   - Moderadores globales / superadmins gestionan reportes de plataforma, suspensiones de cuenta y apelaciones.
3. **Bootstrap seguro de `miguelitodiaz169`:**
   - El rol `super_admin` vive exclusivamente en la tabla `admin_roles`.
   - `POST /api/v1/admin/bootstrap` solo funciona cuando `COUNT(*) FROM admin_roles WHERE role='super_admin' AND revoked_at IS NULL` es `0`.
   - Exige sesión autenticada válida + username exacto `miguelitodiaz169` (configurable vía `ADMIN_BOOTSTRAP_USERNAME`) + encabezado/cuerpo con `ADMIN_BOOTSTRAP_SECRET` verificado en tiempo constante.
   - Registra el evento en `audit_logs`.

## Consecuencias
- Ningún usuario puede auto-asignarse permisos de administrador.
- El panel móvil y web consultan `/api/v1/auth/me` (que lee `admin_roles` en D1) para mostrar opciones administrativas.
