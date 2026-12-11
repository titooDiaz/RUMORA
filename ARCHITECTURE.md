# RUMORA — Arquitectura del Sistema (FASE 1)

**Versión:** 1.0  
**Patrón principal:** Monolito Modular en el borde (Cloudflare Workers) + Cliente Móvil Multiplataforma (Flutter) + Panel Administrativo SPA (React + TypeScript)

---

## 1. Vista General de Arquitectura

```mermaid
flowchart TD
    subgraph Clients["Clientes"]
        Mobile["Flutter App\n(Android + iOS)"]
        AdminUI["Panel Administrativo\n(React + TS / Cloudflare Pages)"]
    end

    subgraph Edge["Cloudflare Edge (Monolito Modular)"]
        Worker["RUMORA API Worker\n(TypeScript + Hono)"]
        MW["Middleware:\nCORS, Auth JWT, Rate Limit,\nQuota Guard, Error Handler"]
        Modules["15+ Módulos de Dominio\n(auth, users, locations, posts,\ncomments, reactions, communities,\npolls, feed, recommendations, trends,\nmap, moderation, notifications,\nadvertising, finance, analytics, admin)"]
    end

    subgraph Data["Persistencia y Almacenamiento"]
        D1[("Cloudflare D1\n(SQLite Serverless)")]
        R2[("Cloudflare R2\n(Imágenes WebP/JPEG\nsin EXIF)")]
    end

    subgraph External["Servicios Gratuitos Externos"]
        Google["Google OAuth 2.0\n(Verificación ID Token)"]
        FCM["Firebase Cloud Messaging\n(HTTP v1 Push)"]
        Maps["OpenFreeMap / OSM\n(Teselas Vectoriales MapLibre)"]
    end

    Mobile -->|HTTPS REST JSON| Worker
    AdminUI -->|HTTPS REST JSON| Worker
    Mobile -->|MapLibre Tiles| Maps
    Worker --> MW --> Modules
    Modules --> D1
    Modules --> R2
    Modules -->|JWKS / TokenInfo| Google
    Modules -->|OAuth2 Service Account JWT| FCM
    FCM -->|Push Android/iOS| Mobile
```

---

## 2. Decisiones Arquitectónicas Clave

1. **Monolito Modular en Cloudflare Workers + Hono + TypeScript:**
   - Un único Worker desplegable minimiza latencia, complejidad operativa y mantiene el tiempo de CPU muy por debajo del límite gratuito de 10 ms por invocación.
   - Cada módulo tiene separación clara: `routes` -> `controller/validation (Zod)` -> `service (reglas de negocio)` -> `repository (queries parametrizadas D1)`.
2. **Base de Datos: Cloudflare D1 (SQLite):**
   - Recomendada como mejor opción bajo restricción de 0 COP y plataforma Cloudflare: nativa al Worker (latencia mínima), migraciones SQL versionadas, transacciones batch, índices compuestos y 5M lecturas/día + 100k escrituras/día en plan gratuito.
3. **Almacenamiento de Archivos: Cloudflare R2 (con modo degradado seguro):**
   - Imágenes comprimidas en cliente (<= 500 KB), validadas en servidor por *magic bytes* (JPEG/PNG/WebP), con eliminación de metadatos EXIF y claves aleatorias no enumerables.
   - Cuota interna estricta y soporte para `MEDIA_STORAGE_MODE=disabled` si no se desea vincular tarjeta aún.
4. **Cliente Móvil Único: Flutter + Dart (Material 3):**
   - Gestión de estado: **Riverpod (`flutter_riverpod`)** por seguridad en tiempo de compilación, inyección limpia de dependencias, testabilidad sin BuildContext y manejo nativo de estados async (`AsyncValue`: carga, error, datos).
   - Navegación declarativa: **GoRouter (`go_router`)** con rutas tipadas, deep links desde notificaciones FCM y `StatefulShellRoute` para la barra inferior de 5 secciones.
   - Networking: **Dio** con interceptores para inyección de `Authorization: Bearer`, renovación automática de refresh token y manejo uniforme de errores.
   - Almacenamiento seguro: **`flutter_secure_storage`** (Android Keystore / iOS Keychain) para tokens; `shared_preferences` para caché ligero y preferencias no sensibles.
5. **Identidad Mixta y Anonimato por Diseño:**
   - En `posts` y `comments`, `author_id` se almacena internamente para anti-abuso, sanciones y trazabilidad legal.
   - Todo DTO público pasa por un serializador estricto (`sanitizePublicAuthor`) que **nunca** incluye `author_id`, `username`, `avatar_url` ni `pseudonym` cuando `identity_mode = 'anonymous'`. En su lugar emite un alias efímero determinista por publicación (ej. `Anónimo #4821` derivado con HMAC+postId) para permitir conversaciones coherentes en comentarios sin revelar la identidad real.
   - Los moderadores comunitarios ven únicamente la vista pública anonimizada. Solo un administrador global (`super_admin` o `global_moderator`) ante un reporte de daño grave puede ejecutar un procedimiento auditado (`audit_logs`) de investigación interna.
6. **Autenticación y Sesiones:**
   - Login móvil con Google mediante Firebase Authentication; el cliente envía el `id_token` de Google al backend (`POST /api/v1/auth/google`), que continúa verificando la identidad y manteniendo las sesiones de la API.
   - El servidor verifica firma criptográfica (JWKS de Google con caché en memoria / endpoint oficial de verificación), `aud` (Client IDs permitidos), `iss` y expiración `exp`. Nunca se confía en claims enviados por el cliente.
   - Los perfiles y datos de producto siguen almacenados en Cloudflare D1; Firebase Authentication no reemplaza la base de datos ni la lógica de servidor en esta arquitectura gratuita.
   - El backend emite:
     - **Access Token JWT (HS256, Web Crypto API):** vida corta (15 minutos), contiene `sub` (userId), `sid` (sessionId), `roles`.
     - **Refresh Token opaco (256 bits aleatorios):** almacenado en `sessions` únicamente como hash `SHA-256`, con rotación obligatoria en cada renovación (`POST /api/v1/auth/refresh`) y detección de reutilización (revoca la familia de sesiones si se reusa un token rotado).
7. **Ubicación Opcional y Privacidad Geográfica:**
   - Modelo jerárquico en tabla `locations`: `department` -> `municipality` -> `sector` / `barrio` / `university`.
   - Semilla inicial completa del Área Metropolitana de Bucaramanga (Bucaramanga, Floridablanca, Girón, Piedecuesta + principales barrios/sectores + universidades: UIS, UNAB, UPB, USTA, UDES, UTS, UDI).
   - El GPS es estrictamente opcional: si el usuario otorga permiso puntual, el cliente o el endpoint `/locations/approximate` asigna el barrio/sector más cercano y **descarta las coordenadas exactas** (no se persisten lat/lng del usuario ni se hace rastreo en segundo plano).
   - En el mapa de actividad local, se aplica **k-anonimato (umbral k >= 3 autores únicos)** por zona antes de mostrar burbujas de actividad.
8. **Ranking Equilibrado y Recomendaciones Geográficas:**
   - Algoritmo determinista y explicable:
     $$\text{Score} = w_{\text{geo}} \cdot S_{\text{geo}} + w_{\text{topic}} \cdot S_{\text{topic}} + w_{\text{pop}} \cdot \ln(1 + I_{\text{unique}}) \cdot D_{\text{recency}} + w_{\text{follow}} \cdot S_{\text{follow}} - P_{\text{diversity}}$$
   - Combina proximidad aproximada (barrio/sector/universidad/municipio), afinidad temática/comunitaria, interacciones ponderadas por usuarios únicos (escala logarítmica para evitar monopolio de cuentas grandes), decaimiento temporal y penalización por repetición de autor/comunidad en la misma página.
   - Adjunta metadato `recommendation_reason` legible para el usuario (ej. *"Popular en Cabecera del Llano"*, *"Relacionado con UIS"*, *"De una comunidad que sigues"*).
9. **Caché y Escalabilidad:**
   - Caché de lectura HTTP (`Cache-Control`) y caché en memoria del isolate (TTL 30–120s) para catálogos de ubicaciones, tendencias y mapa agregado, reduciendo lecturas D1.
   - Paginación basada en cursor/offset acotado (`limit <= 30`) con deduplicación en cliente.
   - Diseño multi-ciudad nativo: toda entidad geográfica referencia `location_id` (sin hardcodear Bucaramanga en lógica), permitiendo abrir Medellín, Bogotá o Cali solo insertando filas en `locations`.

---

## 3. Seguridad y Defensa en Profundidad

- Consultas SQL 100% parametrizadas (`stmt.bind(...)`) en D1 -> prevención total de SQL Injection.
- Validación estricta de esquemas de entrada con **Zod** en todas las rutas.
- Rate limiting por IP + usuario (ventana deslizante en memoria + persistencia para endpoints sensibles como auth, creación de posts, reportes y bootstrap admin).
- Separación de roles (`user`, `community_moderator`, `community_owner`, `global_moderator`, `super_admin`) validada siempre en backend contra `admin_roles` / `community_members`.
- Bootstrap seguro de `miguelitodiaz169`: endpoint `POST /api/v1/admin/bootstrap` protegido por `ADMIN_BOOTSTRAP_SECRET` (comparación en tiempo constante), operable una sola vez cuando no existe ningún `super_admin`, requiriendo sesión Google autenticada cuya cuenta tenga `username = 'miguelitodiaz169'` (o correo verificado configurado en `ADMIN_BOOTSTRAP_EMAIL`), con registro obligatorio en `audit_logs`.
- Eliminación de cuenta conforme a Ley 1581 de 2012: revoca sesiones, anonimiza/borra datos personales, elimina tokens de dispositivos y registra auditoría sin retener PII innecesaria.
