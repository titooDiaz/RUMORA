# RUMORA — Manual de Instalación, Administración y Despliegue (FASE 24)

**Presupuesto inicial:** `0 COP` (Cloudflare Free Tier + Firebase Spark + OpenFreeMap/OSM + GitHub Actions).

---

## 1. Instalación y Ejecución Local

### 1.1. Backend (Cloudflare Workers + D1 + R2 local)
```bash
cd backend
cp .dev.vars.example .dev.vars
# Edita .dev.vars con secretos aleatorios locales
npm install
npm run db:migrate:local
npm run dev
# API disponible en http://localhost:8787
# Health: http://localhost:8787/api/v1/health
# OpenAPI: http://localhost:8787/api/v1/openapi.json
```

### 1.2. Panel Administrativo (React + Vite)
```bash
cd admin
npm install
VITE_API_URL=http://localhost:8787 npm run dev
# Disponible en http://localhost:5173
```

### 1.3. Aplicación Móvil (Flutter — Android e iOS)
```bash
cd mobile
flutter pub get
# Emulador Android (10.0.2.2 apunta al localhost del host):
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:8787 --dart-define=ENABLE_DEV_LOGIN=true
# GOOGLE_SERVER_CLIENT_ID ya tiene el OAuth Client ID Web de RUMORA como valor predeterminado.
```

---

## 2. Despliegue a Producción (Intervención Humana Requerida)

Los pasos siguientes requieren credenciales propias del propietario del proyecto:

### 2.1. Cloudflare D1 y Worker
```bash
cd backend
npx wrangler login
npx wrangler d1 create rumora-db
# Copiar el database_id generado en backend/wrangler.toml
npx wrangler d1 migrations apply rumora-db --remote
# Configurar secretos (NUNCA subirlos a Git):
npx wrangler secret put JWT_SECRET --env production
npx wrangler secret put ANON_SALT --env production
npx wrangler secret put ANALYTICS_SALT --env production
npx wrangler secret put GOOGLE_CLIENT_IDS --env production
npx wrangler secret put ADMIN_BOOTSTRAP_SECRET --env production
# Opcionales para FCM HTTP v1:
npx wrangler secret put FCM_PROJECT_ID --env production
npx wrangler secret put FCM_CLIENT_EMAIL --env production
npx wrangler secret put FCM_PRIVATE_KEY --env production
npx wrangler deploy --env production
```

### 2.2. Cloudflare R2 (Opcional según decisión de método de pago)
- Cloudflare R2 ofrece 10 GB/mes gratis, pero **exige método de pago registrado** y no aplica hard-cap automático.
- Por defecto `wrangler.toml` deja `MEDIA_STORAGE_MODE = "disabled"` en producción para garantizar **0 cargos inesperados**.
- Para habilitar imágenes en producción:
  1. Activar R2 en Cloudflare Dashboard y crear el bucket `rumora-media`.
  2. Cambiar `MEDIA_STORAGE_MODE = "r2"` en `[env.production.vars]` y redesplegar.
  3. Monitorear la pestaña **Dashboard & Cuotas** en el Panel Admin + alertas de Cloudflare Dashboard.

### 2.3. Panel Administrativo en Cloudflare Pages
1. Conectar el repositorio GitHub a Cloudflare Pages (plan gratuito).
2. Root directory: `admin` | Build command: `npm run build` | Output directory: `dist`.
3. Variable de entorno: `VITE_API_URL=https://tu-worker.workers.dev`.

### 2.4. Bootstrap Seguro del Superadministrador (`miguelitodiaz169`)
1. Inicia sesión con Google OAuth en RUMORA o en el Panel Admin y asegúrate de que tu perfil tenga `username = "miguelitodiaz169"`.
2. Ejecuta el formulario de activación en el Panel Admin o realiza una única petición autenticada:
   ```bash
   curl -X POST https://tu-worker.workers.dev/api/v1/admin/bootstrap \
     -H "Authorization: Bearer <ACCESS_TOKEN>" \
     -H "Content-Type: application/json" \
     -d '{"bootstrapSecret":"<ADMIN_BOOTSTRAP_SECRET>"}'
   ```
3. El rol `super_admin` queda persistido en `admin_roles` y auditado en `audit_logs`. Cualquier intento posterior devuelve HTTP 409.

### 2.5. Firebase Authentication (Plan Spark) & Firebase Cloud Messaging
1. En Firebase Console, abre **Authentication > Sign-in method**, habilita **Google**, elige el correo de asistencia y guarda. No vincules facturación si quieres permanecer en Spark.
2. En **Project settings > General**, selecciona la app Android `co.rumora.rumora` y añade las huellas SHA-1 y SHA-256. Para obtener las huellas debug en Linux, ejecuta `keytool -list -v -alias androiddebugkey -keystore "$HOME/.android/debug.keystore" -storepass android -keypass android`. Añade también las huellas de la clave de release antes de publicar.
3. Vuelve a descargar `google-services.json` después de activar Google y actualizar las huellas. Registra/selecciona la app iOS `co.rumora.rumora` y descarga también el `GoogleService-Info.plist` actualizado.
4. Coloca los archivos en `mobile/android/app/google-services.json` y `mobile/ios/Runner/GoogleService-Info.plist`. Ambos están excluidos por `.gitignore`; no los subas a Git.
5. El OAuth Client ID Web de RUMORA ya está configurado como valor predeterminado en Flutter y en `backend/.dev.vars.example`. En producción, pega ese mismo ID al ejecutar `npx wrangler secret put GOOGLE_CLIENT_IDS --env production`. Si agregas más audiencias, sepáralas por comas. El Client ID no es un secreto; nunca incluyas un Client Secret en la app.
6. El `REVERSED_CLIENT_ID` del plist está registrado como URL scheme de iOS en `Info.plist`.
7. El cliente inicia sesión en Firebase Authentication con Google y sigue enviando el ID token de Google al Worker. El Worker conserva la autorización, las sesiones y los datos de negocio en D1; Firebase Authentication no sustituye el backend.
8. Firebase Authentication es el único servicio Firebase usado en esta arquitectura Spark. Firestore, Cloud Functions y Firebase Storage no forman parte del despliegue actual; las operaciones de negocio siguen en el Worker y las imágenes permanecen deshabilitadas en producción hasta configurar almacenamiento.
9. Para notificaciones push, el Worker puede continuar usando FCM HTTP v1. Configura las credenciales de servicio como secretos de Cloudflare; nunca las guardes en el cliente ni en Git.

---

## 3. Compilación y Publicación en Tiendas

### Android (APK de pruebas y AAB de producción)
```bash
cd mobile
flutter build apk --release --dart-define=API_BASE_URL=https://tu-worker.workers.dev
flutter build appbundle --release --dart-define=API_BASE_URL=https://tu-worker.workers.dev
```
- Google Sign-In usa el OAuth Client ID Web configurado como valor público predeterminado en `AppConfig`. Puedes sobrescribirlo con `--dart-define=GOOGLE_SERVER_CLIENT_ID=...` si compilas para otro proyecto.
- **Google Play Console:** requiere pago único de US\$25 al publicar oficialmente. Para pilotos locales (UIS/Bucaramanga) puede distribuirse el APK firmado a 0 COP.

### iOS (IPA, TestFlight y App Store)
- Requiere macOS + Xcode (local o runner `macos-latest` de GitHub Actions / Codemagic free tier 500 min/mes).
- Para compilar `.ipa` firmado y subir a TestFlight/App Store se requiere membresía activa de **Apple Developer Program** (US\$99/año).
```bash
flutter build ipa --release --dart-define=API_BASE_URL=https://tu-worker.workers.dev
```
