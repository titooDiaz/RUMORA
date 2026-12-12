# RUMORA — Estado de la migración a Firebase

## Objetivo

Usar Firebase como plataforma de producción para autenticación, API, datos,
archivos, notificaciones y hosting. La migración no conserva datos de D1/R2.

## Estado de implementación

- Flutter usa Firebase Authentication y apunta por defecto al dominio Firebase
  Hosting; no requiere un backend local.
- El panel web usa Firebase Authentication y el rewrite `/api/**` de Hosting.
- Cloud Functions implementa autenticación/perfiles, contenido, comunidades,
  relaciones sociales, búsqueda, mapa, moderación, administración, finanzas y
  anuncios con Firestore y Cloud Storage.
- Las notificaciones se guardan en Firestore y se envían mediante Firebase
  Cloud Messaging, respetando preferencias, deduplicación y límite horario.
- El feed inserta anuncios aprobados y activos según ubicación y el límite de
  impresiones configurado por usuario.
- Se añadieron reglas e índices iniciales de Firestore/Storage, configuración
  Firebase y CI. La migración de datos antiguos de D1/R2 se omite por decisión
  del propietario.
- Implementación y validación local completadas. Aún no está en producción:
  no se ha desplegado ni probado contra Firestore, Storage o FCM reales.
- Los módulos Firebase mantienen límites de lectura de hasta 1.000 documentos
  en varias listas y la búsqueda no ofrece búsqueda de texto completo.

## Verificación local disponible

- `npm --prefix backend run typecheck`, `npm --prefix backend run test` (38
  pruebas) y `npm --prefix backend run build` pasan.
- El build del panel pasa con configuración Firebase de prueba.
- `flutter pub get` pasa; los archivos móviles afectados no muestran errores
  Dart. La suite Flutter debe ejecutarse en CI o en un entorno con Flutter CLI.
- Las pruebas backend usan dobles; las pruebas contra emuladores o servicios
  Firebase reales siguen pendientes.

## Requiere acceso del propietario antes de producción

1. Vincular facturación Blaze al proyecto `rumora-ae053`. Cloud Functions lo
   requiere; configurar alertas y, si conviene, un spend cap.
2. Crear Firestore en `us-central1`, habilitar Cloud Storage y Google como
   proveedor de Firebase Authentication.
3. Registrar la app web y configurar `VITE_FIREBASE_API_KEY`,
   `VITE_FIREBASE_AUTH_DOMAIN` y `VITE_FIREBASE_APP_ID`.
4. Proporcionar localmente los archivos Firebase Android/iOS, y guardarlos como
   secretos CI Base64 si se requieren builds móviles en GitHub Actions.
5. Autenticarse en Firebase CLI y ejecutar el despliegue cuando se quiera
   publicar la migración validada localmente.

No se han compartido ni incluido credenciales en el repositorio. No se ha
activado facturación, no se ha desplegado y no se han importado datos anteriores.
Consulta [DEPLOYMENT.md](./DEPLOYMENT.md) y [COST_CONTROL.md](./COST_CONTROL.md).
