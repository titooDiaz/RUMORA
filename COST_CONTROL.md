# RUMORA — Facturación y control de costos

## Importante

La arquitectura Firebase no garantiza operación a costo cero. Cloud Functions
requiere el plan Blaze con una cuenta de facturación vinculada; Firestore,
Cloud Storage, Functions y Hosting pueden generar cargos según uso y región.
No se han configurado ni autorizado cargos desde este repositorio. Antes de
desplegar, revisa los precios vigentes de Firebase y Google Cloud para
`us-central1`.

Las alertas de presupuesto son notificaciones, no un límite de gasto. Google
Cloud también ofrece spend caps para Cloud Functions for Firebase, que pueden
pausar nuevas invocaciones al alcanzar el umbral configurado. No son un tope
absoluto: el reporte de consumo puede retrasarse y producir cargos por encima
del monto, y la pausa deja la API indisponible durante el resto del período.
Consulta la [documentación de spend caps](https://firebase.google.com/docs/projects/billing/spend-caps).

## Servicios utilizados

| Servicio | Uso | Consideración |
|---|---|---|
| Firebase Authentication | Inicio de sesión Google y tokens de identidad | Revisa cuotas y condiciones vigentes del proyecto. |
| Cloud Functions | API REST y lógica de negocio | Requiere Blaze; puede facturar solicitudes, cómputo y red. |
| Cloud Firestore | Perfiles, publicaciones y datos de producto | Lecturas, escrituras, almacenamiento y tráfico dependen del uso y región. |
| Cloud Storage | Medios subidos por usuarios | Almacenamiento, operaciones y transferencia pueden generar cargos. |
| Firebase Hosting | Panel administrativo y proxy `/api/**` | Verifica límites incluidos y precios de transferencia. |
| Firebase Cloud Messaging | Notificaciones push | No almacenes secretos de servicio en clientes o repositorio. |
| OpenStreetMap/OpenFreeMap | Mapa y teselas | Cumple términos de uso y atribución del proveedor de teselas. |

## Recomendaciones operativas

1. Antes del primer despliegue, configura alertas de presupuesto y considera un
   spend cap para Cloud Functions. Entiende el posible exceso por retraso de
   reporte y la interrupción del servicio al alcanzar el umbral.
2. Monitorea invocaciones, errores, duración y concurrencia de Cloud Functions;
   establece límites de instancias adecuados al tráfico esperado.
3. Vigila lecturas/escrituras de Firestore, tamaño de documentos, almacenamiento
   y descargas de Storage. Evita consultas sin límites y paginación sin tope.
4. Define límites de tamaño y validación de medios. Revisa periódicamente
   archivos huérfanos y políticas de retención.
5. No habilites integraciones pagas adicionales sin revisar primero su costo.
6. No subas claves de cuentas de servicio, archivos de configuración privados ni
   credenciales a Git. Las Functions deben usar su identidad administrada.

La migración no importa los datos de Cloudflare D1 o R2. Una instalación nueva
comienza sin esos registros y medios; esto reduce la complejidad de migración,
pero no elimina los costos de operación de Firebase.
