# RUMORA — Instalación y despliegue en Firebase

RUMORA usa Firebase Authentication, Cloud Functions, Firestore, Cloud Storage,
Firebase Cloud Messaging y Firebase Hosting. La API y la persistencia de negocio
se ejecutan en Firebase; no hace falta iniciar un Worker ni una base de datos
local para usar la aplicación.

## Requisitos

- Node.js 22 para Cloud Functions.
- Firebase CLI y acceso de propietario/editor al proyecto `rumora-ae053`.
- Flutter para compilar las aplicaciones móviles.
- Plan Blaze para desplegar Cloud Functions y habilitar los servicios que lo
  requieran. Configura alertas de presupuesto y evalúa un spend cap de Cloud
  Functions; puede pausar la API y el reporte de consumo puede retrasarse.

## Preparación inicial en Firebase Console

1. Confirma el proyecto `rumora-ae053` y vincula facturación (Blaze).
2. En **Authentication**, habilita el proveedor Google y agrega los dominios
   autorizados donde se publicará Hosting y el panel.
3. Crea la base de datos Firestore predeterminada en `us-central1`.
4. Habilita Cloud Storage y crea/selecciona el bucket predeterminado.
5. Registra una app web Firebase. Guarda `apiKey`, `authDomain` y `appId` de la
   configuración web; son valores públicos de cliente, no claves de servicio.
6. Para Android/iOS, registra las apps con identificador `co.rumora.rumora`,
   descarga `google-services.json` y `GoogleService-Info.plist`, y configúralos
   localmente. No subas esos archivos al repositorio.
7. Registra las huellas SHA-1 y SHA-256 de las claves Android debug y release en
   Firebase. Después de cambiar huellas o proveedores, vuelve a descargar
   `google-services.json`.
8. Comprueba que el OAuth Client ID Web de Google usado por Flutter corresponde
   al proyecto Firebase. Si compilas contra otro proyecto, configura
   `GOOGLE_SERVER_CLIENT_ID` con `--dart-define`; nunca incluyas un Client Secret
   en la app.
9. Para notificaciones iOS, configura la clave APNs en la sección de Cloud
   Messaging de Firebase.

Las reglas de Firestore y Storage niegan el acceso directo desde clientes. Las
operaciones de negocio deben pasar por la API autenticada de Cloud Functions.
No descargues ni distribuyas claves de cuentas de servicio: Functions usa su
identidad de servicio administrada.

## Compilar y desplegar

Desde la raíz del repositorio, configura las variables web y despliega:

```bash
export VITE_FIREBASE_API_KEY="valor-de-la-app-web"
export VITE_FIREBASE_AUTH_DOMAIN="rumora-ae053.firebaseapp.com"
export VITE_FIREBASE_PROJECT_ID="rumora-ae053"
export VITE_FIREBASE_APP_ID="id-de-la-app-web"

firebase login
firebase use rumora-ae053
firebase functions:secrets:set ADMIN_BOOTSTRAP_SECRET
firebase functions:secrets:set ANALYTICS_SALT
firebase deploy --only firestore:rules,firestore:indexes,storage,functions,hosting
```

Introduce ambos secretos en el prompt interactivo de Firebase CLI; no los pegues
en el chat ni los guardes en el repositorio. La Function los declara como
Secret Manager bindings.

El predeploy compila Cloud Functions y el panel. Hosting sirve el panel web y
redirige `/api/**` a la función `api` en `us-central1`. El panel y la app móvil
usan el rewrite de Hosting para llegar a la API. En producción, deja
`VITE_API_URL` vacío para que el panel use ese rewrite. No configures una URL
`localhost`.

Para un despliegue desde CI, agrega las cuatro variables `VITE_FIREBASE_*` como
variables del repositorio y proporciona los archivos de configuración móviles
como secretos Base64 `FIREBASE_ANDROID_CONFIG_BASE64` y
`FIREBASE_IOS_CONFIG_BASE64`. Los secretos nunca deben imprimirse en logs.

## Desarrollo sin backend local

La app móvil usa Cloud Functions por defecto en debug y release. El panel puede
ejecutarse con Vite y apuntar a la función desplegada; no es necesario iniciar
un Worker ni D1. No definas `API_BASE_URL` ni `VITE_API_URL` con una dirección
local.

Los emuladores de Firebase son opcionales para pruebas aisladas. No se requieren
para compilar ni para usar una instalación conectada al proyecto Firebase.

## Compilación móvil

```bash
cd mobile
flutter pub get
flutter build appbundle --release
```

Para iOS se requiere macOS y Xcode:

```bash
cd mobile
flutter build ipa --release
```

Google Play Console requiere su cuota de registro. Publicar en App Store o
TestFlight requiere una membresía vigente de Apple Developer. Firma las
aplicaciones con tus propias credenciales y no las guardes en Git.

## Datos

La migración se realiza sin importar los registros anteriores de D1/R2. La
primera instalación Firebase inicia con Firestore y Storage vacíos, excepto por
los datos iniciales que el backend incluya explícitamente.
