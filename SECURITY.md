# RUMORA — Seguridad, Privacidad y Marco Normativo (FASE 21)

**Última actualización:** 2026-12-08  
> **Aviso legal:** Los documentos jurídicos incluidos en `docs/security/` son borradores técnicos alineados con la normativa colombiana aplicable y **no constituyen certificación legal definitiva**; deben ser revisados por un abogado especialista antes del lanzamiento comercial masivo.

---

## 1. Controles de Seguridad Implementados y Verificados

| Dominio | Control Implementado | Evidencia |
|---|---|---|
| **Autenticación** | Verificación server-side de Google ID Token (`oauth2.googleapis.com/tokeninfo`, validación de `iss`, `aud`, `exp`). Nunca se almacenan contraseñas de Google. `dev-login` bloqueado con HTTP 403 en `ENVIRONMENT=production`. | `backend/src/modules/auth/auth.routes.ts` + test `production dev-login block` |
| **Sesiones** | Access Token JWT HS256 (15 min) + Refresh Token opaco (256 bits) almacenado solo como hash SHA-256 en D1, con rotación obligatoria y revocación completa de la familia de tokens ante detección de reutilización. | `auth.routes.ts` + test `session rotation & reuse detection` |
| **Autorización y Roles** | Roles verificados contra `admin_roles` y `community_members` en cada petición en backend. Ningún privilegio depende del cliente Flutter ni de comparaciones locales de `username`. | `backend/src/middleware/auth.ts` |
| **Bootstrap Administrativo** | `POST /api/v1/admin/bootstrap` operable una sola vez, exige sesión autenticada de `miguelitodiaz169` + secreto `ADMIN_BOOTSTRAP_SECRET` comparado en tiempo constante (`timingSafeEqual`) + registro inmutable en `audit_logs`. | `admin.routes.ts` + test `secure admin bootstrap` |
| **Protección de Anonimato** | `sanitizePublicAuthor()` elimina `authorId`, `username` y `avatarUrl` en todos los endpoints públicos, búsqueda, comentarios y cola de moderación comunitaria. Filtro `/posts?username=X` solo consulta `identity_mode='public'`. | `shared/anonymity.ts` + test `strict anonymity` |
| **Base de Datos** | 100% consultas parametrizadas (`stmt.bind(...)`) en D1, restricciones `CHECK`/`UNIQUE` y claves foráneas activas. | `backend/migrations/0001_initial_schema.sql` |
| **Archivos e Imágenes** | Validación por *magic bytes* (JPEG/PNG/WebP), rechazo de ejecutables/archivos disfrazados, tamaño máximo 500 KB, eliminación de segmentos JPEG APP1/EXIF en servidor y cliente, `X-Content-Type-Options: nosniff`. | `shared/media.ts` + tests unitarios e integración |
| **Rate Limiting** | Ventanas deslizantes en `auth`, `posts`, `comments`, `reports`, `media`, `ad_events` y `admin/bootstrap` con respuesta HTTP 429 y `Retry-After`. | `middleware/rateLimit.ts` |
| **Privacidad Geográfica** | GPS estrictamente opcional; `/locations/approximate` asigna barrio/municipio y nunca persiste lat/lng del usuario; mapa aplica k-anonimato (`k >= 3` autores únicos). | `locations.routes.ts`, `map.routes.ts` + test `k-anonymity map` |
| **Publicidad sin PII** | `ad_events` usa `user_hash` con sal rotativa y `approx_location_id`. Los anunciantes solo consultan impresiones, clics y CTR agregados. | `advertising.routes.ts` |
| **Eliminación de Cuenta** | `DELETE /api/v1/auth/account` revoca sesiones, borra `device_tokens` y `accounts`, limpia email/nombre/avatar/ubicación y anonimiza el registro en `users` registrando auditoría. | `auth.routes.ts` + test `account deletion` |

---

## 2. Normativa Colombiana Contemplada

- **Ley 1581 de 2012 (Habeas Data / Protección de Datos Personales):** Autorización previa e informada, finalidad legítima, minimización de datos, derecho a conocer, actualizar, rectificar y suprimir (`DELETE /api/v1/auth/account`).
- **Derecho a la intimidad y al buen nombre (Art. 15 Constitución Política):** Analizador contextual de doxxing/exposición de datos, reportes de difamación/acoso y mecanismo de revisión humana y apelación.
- **Derechos de autor y comercio electrónico / publicidad (Ley 1480 de 2011 - Estatuto del Consumidor):** Etiquetado explícito (`Publicidad local`) en todo anuncio comercial, prohibición de anuncios engañosos o invasivos y canal de denuncias.

Documentos detallados:
- [Política de Privacidad](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/docs/security/PRIVACY_POLICY.md)
- [Términos y Condiciones](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/docs/security/TERMS_AND_CONDITIONS.md)
- [Política de Tratamiento de Datos (Ley 1581)](file:///home/jorge/Documentos/Programacion/repos_github/RUMORA/docs/security/DATA_TREATMENT_POLICY_CO.md)
