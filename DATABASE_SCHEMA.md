# RUMORA — Modelo de datos en Firestore

## Persistencia

La base de datos de producción es Cloud Firestore en `us-central1`. No hay
migración automática de las tablas D1: la base nueva comienza vacía, salvo las
ubicaciones iniciales incluidas con el backend. Las reglas deniegan el acceso
directo desde los clientes; las operaciones pasan por Cloud Functions y el SDK
Firebase Admin.

Firestore no aplica claves foráneas. Las rutas validan pertenencia y permisos en
el backend, y usan transacciones o batches cuando una operación modifica
documentos relacionados.

## Colecciones principales

| Colección | Contenido |
|---|---|
| `users` | Perfil, estado, ubicación aproximada, preferencias públicas y roles asignados. |
| `usernames` | Reserva de nombres de usuario únicos. |
| `user_preferences` | Preferencias de notificación, identidad y personalización. |
| `locations` | Catálogo de ubicaciones; complementado por la semilla JSON incluida. |
| `posts` | Publicaciones, autor interno, identidad mostrada, etiquetas, visibilidad e indicadores agregados. |
| `comments` | Comentarios y respuestas vinculados a una publicación. |
| `polls` | Encuestas; los votos individuales viven en la subcolección `votes`. |
| `reactions` | Reacciones únicas por usuario, tipo y contenido objetivo. |
| `communities` | Datos y reglas de las comunidades. |
| `community_members` | Membresía, rol y estado de cada usuario en una comunidad. |
| `community_invites` | Invitaciones con código, caducidad y estado de uso. |
| `follows`, `user_blocks` | Relaciones de seguimiento y bloqueo entre usuarios. |
| `notifications`, `device_tokens` | Bandeja de notificaciones y tokens FCM por dispositivo. |
| `reports`, `moderation_actions`, `appeals` | Reportes, decisiones de moderación y apelaciones. |
| `admin_roles`, `platform_config`, `audit_logs` | Roles, configuración y auditoría administrativa. |
| `advertisers`, `advertisements`, `ad_events`, `ad_event_dedup` | Anunciantes, campañas, métricas agregadas y deduplicación. |
| `financial_entries`, `analytics_events`, `quota_usage` | Registros financieros, métricas operativas y cuotas internas. |
| `route_rate_limits` | Contadores de limitación de solicitudes para operaciones sensibles. |

Las rutas de Firebase son la fuente de verdad para el formato vigente de cada
documento. Los campos pueden evolucionar sin una migración SQL central; cambios
compatibles deben conservar lecturas de documentos creados por versiones
anteriores.

## Archivos

Las imágenes de publicaciones se guardan en Cloud Storage bajo el prefijo
`posts/{postId}/`. El servidor valida y sanea la imagen antes de almacenarla.
Los clientes acceden a través de la API; las reglas de Storage no permiten
lecturas ni escrituras directas.

## Índices compuestos

Los índices requeridos para consultas compuestas están declarados en
[firestore.indexes.json](./firestore.indexes.json):

- Comentarios por publicación, ordenados por fecha.
- Miembros de comunidad filtrados por comunidad y usuario.

Los índices de campo único usan la configuración predeterminada de Firestore.
Si una consulta nueva requiere un índice, agrégalo al archivo y despliega junto
con las reglas.
