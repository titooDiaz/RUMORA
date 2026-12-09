# RUMORA — Manual de Administración (Entregable #19)

## 1. Acceso y Bootstrap del Superadministrador (`miguelitodiaz169`)
1. La cuenta `miguelitodiaz169` **no recibe privilegios por su nombre de usuario en la app**.
2. Todos los permisos se verifican contra la tabla `admin_roles` en Cloudflare D1.
3. Para activar el primer `super_admin` (operación de uso único):
   - Iniciar sesión con Google OAuth (o dev login en entorno local).
   - Abrir el Panel Administrativo (`admin/`) o invocar `POST /api/v1/admin/bootstrap` enviando el secreto `ADMIN_BOOTSTRAP_SECRET`.
   - Verificar en `Auditoría` la entrada `admin_bootstrap_super_admin_granted`.
4. Una vez activo, el botón **Administración** aparecerá automáticamente en el Perfil móvil y el Panel Web habilitará todas las secciones.

## 2. Roles Administrativos Disponibles
- `super_admin`: acceso completo, gestión de roles, configuración global e investigación auditada de reportes graves.
- `global_moderator`: cola global de reportes, sanciones de plataforma (`mute_user`, `suspend_user`, `hide_content`, `remove_content`) y revisión de apelaciones.
- `ads_admin`: aprobación de anunciantes y control de campañas (`active`, `paused`, `rejected`).
- `finance_admin`: registro de ingresos/gastos y consulta de balances, utilidad y punto de equilibrio.

## 3. Reglas de Moderación Híbrida y Protección del Anonimato
- **No censurar** humor, opiniones polémicas, críticas o lenguaje coloquial.
- **Sí intervenir** ante amenazas, acoso dirigido, extorsión, doxxing, difusión de datos personales, imágenes íntimas no consentidas o contenido ilegal.
- Los moderadores comunitarios gestionan su propia comunidad y **nunca ven la identidad privada** de publicaciones anónimas.
- Si una autoridad legal o investigación de daño crítico requiere identificar un autor anónimo, el `super_admin` usa `POST /api/v1/moderation/investigate-anonymous` con `reportId` y justificación legal >= 20 caracteres; la acción queda grabada de forma inmutable en `audit_logs`.

## 4. Operación Financiera y Control de Costos (0 COP)
- Registrar ingresos **separando** etapa `estimated`, `invoiced` y `collected`.
- Nunca registrar impresiones ni clics como dinero cobrado.
- Registrar horas de desarrollo y mantenimiento bajo `labor_development` (`accrued`) aunque sean aportes no remunerados, para medir el punto de equilibrio real.
- Revisar semanalmente **Dashboard & Cuotas** y el Cloudflare Dashboard para validar que Workers, D1 y R2 se mantienen por debajo del 70% de la capa gratuita.
