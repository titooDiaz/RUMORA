# RUMORA — Arquitectura Firebase

## Vista general

```mermaid
flowchart TD
    Mobile["Flutter\nAndroid / iOS"]
    Admin["Panel React / Vite"]
    Hosting["Firebase Hosting"]
    API["Firebase Cloud Function\nNode.js + Hono"]
    Auth["Firebase Authentication"]
    DB[("Cloud Firestore")]
    Storage[("Firebase Cloud Storage")]
    FCM["Firebase Cloud Messaging"]
    Tiles["OpenStreetMap / proveedor de teselas"]

    Admin --> Hosting
    Hosting -->|/api/**| API
    Mobile -->|HTTPS JSON + Firebase ID token| Hosting
    API --> Auth
    API --> DB
    API --> Storage
    API --> FCM
    Mobile --> Tiles
```

La API Firebase es el único backend de ejecución. La app móvil y Hosting
redirigen `/api/**` a la misma Cloud Function. No es necesario desplegar ni
iniciar un servidor local, Worker, Cloudflare D1 o R2.

## Componentes

- **Clientes:** Flutter para Android/iOS y un panel administrativo SPA con React,
  TypeScript y Vite.
- **Identidad:** Firebase Authentication con Google. El cliente envía el Firebase
  ID token como Bearer; la Function lo valida con Firebase Admin antes de
  atender una solicitud autenticada.
- **API:** una Cloud Function HTTP en `us-central1`, construida con Hono y
  TypeScript. Centraliza autorización, validación de entradas y reglas de
  negocio; el SDK Admin se usa solo en servidor.
- **Datos:** Cloud Firestore es la persistencia de negocio. Los clientes no
  acceden directamente a sus colecciones; las reglas están cerradas y el acceso
  se realiza por la API.
- **Medios:** Firebase Cloud Storage. Las subidas se validan en la API y las
  reglas no permiten acceso directo anónimo desde los clientes.
- **Notificaciones:** Firebase Cloud Messaging, con tokens de dispositivo
  vinculados a la cuenta.
- **Hosting:** Firebase Hosting sirve el panel web y conecta las solicitudes
  `/api/**` con la Function.
- **Mapas:** el cliente consume teselas del proveedor configurado; no se guardan
  coordenadas GPS exactas del usuario como parte de la selección aproximada de
  ubicación.

## Flujo de autenticación

1. La persona inicia sesión con Google mediante Firebase Authentication.
2. Flutter o el panel envía el ID token a la API usando
   `Authorization: Bearer <Firebase ID token>`.
3. La Function verifica el token y aprovisiona o recupera el perfil de Firestore.
4. Las solicitudes posteriores usan el mismo mecanismo; Firebase Authentication
   administra la identidad y la API controla los permisos de negocio.
5. Cerrar sesión se realiza en el cliente y elimina o revoca los tokens de
   dispositivo según la opción seleccionada. La eliminación de cuenta debe
   limpiar los datos asociados de Firebase.

## Seguridad y privacidad

- El cliente nunca recibe credenciales de Firebase Admin ni permisos de servidor.
- Firestore y Storage se mantienen cerrados a lecturas/escrituras directas de
  clientes; las reglas deben desplegarse junto con la aplicación.
- El backend valida esquema, longitud y permisos para cada operación. El control
  de roles administrativos y de moderación se aplica en servidor.
- El GPS es opcional; el endpoint de ubicación aproximada usa coordenadas solo
  para encontrar una ubicación registrada y no debe persistirlas.
- La identidad pública/anónima se separa de la identidad interna usada para
  moderación y protección contra abuso.
- La configuración web Firebase (`apiKey`, `authDomain`, `appId`) es pública;
  las claves de cuenta de servicio y otros secretos nunca se incluyen en el
  cliente ni en Git.

## Desarrollo y despliegue

No se requiere backend local para desarrollar clientes: se pueden ejecutar el
panel o la app móvil y conectarlos al Hosting desplegado. Los emuladores Firebase son
opcionales para pruebas aisladas. Cloud Functions requiere el plan Blaze; revisa
[DEPLOYMENT.md](./DEPLOYMENT.md) y [COST_CONTROL.md](./COST_CONTROL.md) antes de
desplegar.

Los datos anteriores de D1 y R2 no se migran. Una base Firebase nueva empieza
vacía, salvo los datos iniciales definidos por el backend.
