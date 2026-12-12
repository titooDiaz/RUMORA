# RUMORA — Seguridad y privacidad

Este documento describe los controles previstos en la arquitectura Firebase. No
es una auditoría de seguridad ni certificación legal; se requiere revisión
profesional de los textos jurídicos antes del lanzamiento comercial.

## Controles de la plataforma

- **Autenticación:** Firebase Authentication gestiona el inicio de sesión.
  Cloud Functions valida los Firebase ID tokens con Firebase Admin, incluyendo
  la comprobación de revocación.
- **Autorización:** roles administrativos, propiedad de recursos y membresía de
  comunidades se verifican en el backend. El cliente no puede otorgarse
  privilegios.
- **Persistencia:** las reglas de Firestore y Cloud Storage deniegan el acceso
  directo de clientes. Las operaciones de negocio usan Firebase Admin desde la
  Function.
- **Entradas:** las rutas validan datos con esquemas Zod. Las imágenes pasan por
  validación y saneamiento del backend antes de guardarse.
- **Privacidad de ubicación:** la ubicación GPS es opcional; la selección
  aproximada devuelve una zona registrada y no persiste las coordenadas
  recibidas.
- **Secretos:** `ADMIN_BOOTSTRAP_SECRET` y `ANALYTICS_SALT` se configuran con
  Firebase Secret Manager. No guardes credenciales de servicio o secretos en
  clientes, Git o el chat.
- **Eliminación de cuenta:** el endpoint de eliminación revoca y borra la
  identidad Firebase, limpia tokens y datos asociados y anonimiza los autores
  del contenido retenido. La política final debe definir qué contenido y medios
  se conservan o eliminan.

## Antes de producción

La migración y el despliegue no han sido ejecutados en el proyecto Firebase. Antes
de abrir el servicio, valida las reglas desplegadas, permisos por rol, límites de
solicitudes, flujos de moderación, eliminación de cuenta y su política de retención, manejo de contenido
anónimo y notificaciones. Comprueba también los logs para asegurar que no
incluyen tokens, secretos ni datos personales innecesarios.

La implementación técnica no sustituye la revisión jurídica de privacidad,
términos y tratamiento de datos personales en Colombia. Los documentos
disponibles en [docs/security/](./docs/security/) son borradores que requieren
validación profesional.
