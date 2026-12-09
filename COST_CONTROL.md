# RUMORA — Control de Costos y Cuotas Gratuitas

**Presupuesto de desarrollo y operación inicial:** `0 COP`  
**Regla estricta:** Nunca habilitar facturación automática. Todos los servicios elegidos tienen nivel gratuito verificado contra documentación oficial (revisado 2026-12-08).

---

## 1. Matriz de Servicios y Cuotas Gratuitas Verificadas

| Servicio | Rol en RUMORA | Cuota Gratuita Oficial | Restricciones / Requisitos de Facturación | Riesgo de Cargo |
|---|---|---|---|---|
| **Cloudflare Workers** | Backend API REST (TypeScript) | 100,000 req/día, 10 ms CPU/invocación, 128 MB RAM, 50 subrequests/req | Sin tarjeta requerida en plan Free. Al superar 100k req/día retorna error 429/límite (no cobra automáticamente). | Ninguno en plan Free |
| **Cloudflare D1** | Base de datos SQLite serverless | Hasta 10 DBs, 5 GB total (500 MB/DB), 5M filas leídas/día, 100k filas escritas/día, 7 días Time Travel | Incluido en plan Free de Workers sin tarjeta. | Ninguno en plan Free |
| **Cloudflare R2** | Almacenamiento de imágenes (posts, avatares, anuncios) | 10 GB-mes almacenamiento, 1M ops Clase A (escritura/lista)/mes, 10M ops Clase B (lectura)/mes, **\$0 egress** | ⚠️ **IMPORTANTE:** Cloudflare exige agregar un método de pago para activar R2 y **NO aplica corte duro automático** si se supera el free tier (cobra excedentes: ~\$0.015/GB, \$4.50/M Clase A, \$0.36/M Clase B). | ⚠️ Medio si no se controla cuota interna |
| **Cloudflare Pages** | Hosting del Panel Administrativo (React + TS) | Sitios ilimitados, ancho de banda ilimitado, 500 builds/mes (1 concurrente), 20k archivos, máx. 25 MiB/archivo | Sin tarjeta requerida en plan Free. | Ninguno en plan Free |
| **Firebase Cloud Messaging (FCM)** | Notificaciones push Android e iOS | **Gratuito e ilimitado** en plan Spark (sin tope de mensajes) | Sin tarjeta de crédito en plan Spark. Solo existen rate limits por segundo para estabilidad. | Ninguno en plan Spark |
| **Google OAuth 2.0** | Autenticación de usuarios | Gratuito | Requiere proyecto Google Cloud sin facturación activa. | Ninguno |
| **MapLibre + OpenFreeMap (datos OSM)** | Mapa interactivo de actividad local | Gratuito, sin API key, sin límite de vistas públicas, uso comercial permitido | Requiere atribución visible a OpenStreetMap y OpenFreeMap; respetar límites si se agregan descargas offline (máx. 3,000 tiles / 50 MB / 4 req paralelas, User-Agent propio). | Ninguno |
| **GitHub Actions** | CI/CD (Linux + macOS iOS build) | Ilimitado en repos públicos; en repos privados plan Free: ~2,000 min Linux o ~193–200 min macOS/mes | No configurar límite de gasto > \$0 en GitHub Billing. | Ninguno con spending limit \$0 |
| **Codemagic (opcional)** | Compilación iOS adicional | 500 min/mes Mac mini M2 (cuenta personal, 1 concurrente) | No activar pay-as-you-go (\$0.095/min). | Ninguno sin tarjeta |

---

## 2. Mitigación Específica para Cloudflare R2 (Cero Sorpresas)

Dado que Cloudflare R2 requiere método de pago para activarse y no tiene hard-cap nativo en el plan gratuito:
1. **Modo de operación seguro (`MEDIA_STORAGE_MODE`):**
   - `r2`: usa Cloudflare R2 con cuotas duras internas estrictas.
   - `disabled`: deshabilita subidas binarias si el propietario prefiere no vincular tarjeta en la fase piloto inicial (el resto de RUMORA funciona al 100% con texto, encuestas, comunidades, mapa y tendencias).
2. **Cuotas duras internas implementadas en backend (`quota` module):**
   - Tamaño máximo de imagen tras compresión cliente: **500 KB** (formato WebP/JPEG optimizado, sin EXIF).
   - Almacenamiento total permitido por guard interno: **8 GB** (80% del límite gratuito de 10 GB) → alerta al 70%, bloqueo automático de nuevas subidas al 85%.
   - Operaciones de escritura (Clase A) mensuales permitidas: **700,000** (70% del límite de 1M).
   - Operaciones de lectura (Clase B) mensuales permitidas: **7,000,000** (70% del límite de 10M) + headers `Cache-Control: public, max-age=604800, immutable` para aprovechar caché HTTP del cliente/CDN.

---

## 3. Presupuestos Operativos Internos y Degradación Controlada

> **Nota de transparencia:** Los presupuestos internos en la tabla `quota_usage` son **controles de aplicación estimados** dentro del Worker. **NO equivalen a un límite oficial de facturación de Cloudflare.** Las cuotas reales deben auditarse periódicamente en el Dashboard de Cloudflare o vía GraphQL Analytics API de Cloudflare.

| Recurso | Cuota Free Cloudflare | Alerta Amarilla (70%) | Degradación Controlada (85%) | Corte de Protección (95%) |
|---|---|---|---|---|
| Requests Worker / día | 100,000 | 70,000 | Desactivar analítica no esencial y caché agresivo en feed/tendencias | Rate limiting estricto en endpoints no críticos; mantener auth y lectura esencial |
| Filas escritas D1 / día | 100,000 | 70,000 | Pausar registro granular de `analytics_events` y reducir frecuencia de impresiones | Bloquear creación masiva y escrituras secundarias |
| Filas leídas D1 / día | 5,000,000 | 3,500,000 | Reducir tamaño de página del feed (de 20 a 12) y aumentar TTL de caché | Servir tendencias y mapa desde caché temporal |
| Subidas R2 / mes | 1,000,000 ops / 10 GB | 700k ops / 7 GB | Reducir cuota diaria de imágenes por usuario | Pausar nuevas subidas de imágenes manteniendo texto y encuestas activos |

---

## 4. Qué Cuotas Pueden Consultarse por API vs Revisión Externa

- **Consultables en la app / Panel Admin (estimación interna en tiempo real):** Solicitudes contabilizadas por el middleware del Worker, escrituras/lecturas estimadas de tablas críticas, bytes subidos a R2 y conteo de operaciones R2 desde `quota_usage`.
- **Requieren revisión externa (Cloudflare Dashboard / Cloudflare GraphQL Analytics API):** Consumo oficial facturable de CPU time, subrequests internos, almacenamiento real físico de índices SQLite en D1, y operaciones R2 ejecutadas por tráfico directo/externo.
