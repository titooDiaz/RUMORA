# ADR-002: Arquitectura de Identidad Mixta y Anonimato Protegido

- **Estado:** Aceptada
- **Fecha:** 2026-12-08

## Contexto
Los usuarios pueden publicar con identidad pública, seudónimo o de forma anónima. El anonimato debe ser real frente a otros usuarios y moderadores comunitarios, pero el sistema debe poder sancionar abusos graves y cumplir requerimientos legales.

## Decisión
1. `posts` y `comments` guardan `author_id` internamente y `identity_mode` (`public` | `pseudonym` | `anonymous`).
2. Toda respuesta HTTP pública pasa por `formatPublicAuthor()`, que elimina por completo `author_id`, `username` y `avatar_url` si `identity_mode === 'anonymous'`, generando un alias contextual `Anónimo #XXXX` usando HMAC-SHA256(`ANON_SALT`, `postId:authorId`) truncado a 4 dígitos hex.
3. Ni usuarios regulares ni moderadores comunitarios reciben `author_id` en ningún endpoint.
4. Las sanciones automáticas o comunitarias sobre publicaciones anónimas operan sobre `post_id` / `comment_id` sin revelar el `author_id` al moderador comunitario.
5. La consulta de identidad subyacente está restringida exclusivamente a `super_admin` / `global_moderator` mediante un endpoint dedicado de investigación de reportes graves que exige `report_id` y `reason` y escribe una entrada inmutable en `audit_logs`.
6. Todas las imágenes subidas son validadas por magic bytes y limpiadas de metadatos EXIF antes de almacenarse.

## Consecuencias
- Garantiza pruebas automatizadas de no-fuga de identidad en todos los endpoints públicos y de moderación comunitaria.
- Permite prevenir abusos y bloqueos de usuarios anónimos desde el backend sin comprometer la privacidad en el cliente.
