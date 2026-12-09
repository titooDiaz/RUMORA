# RUMORA — Auditoría del Entorno (FASE 0)

**Fecha de auditoría:** 2026-12-08  
**Repositorio:** `/home/jorge/Documentos/Programacion/repos_github/RUMORA`  
**Rama activa:** `main` (`origin`: `https://github.com/titooDiaz/RUMORA.git`)  
**Commit inicial detectado:** `e436327` (`Initial commit`)

---

## 1. Inspección del Repositorio (0.1 – 0.4)

| Verificación | Resultado | Evidencia |
|---|---|---|
| Directorio raíz | Limpio, sin código fuente previo | Solo existen `.git/`, `.gitignore`, `LICENSE`, `README.md` (`# RUMORA`) |
| Git instalado | Sí | `/usr/bin/git`, árbol de trabajo limpio en `main` |
| Remoto configurado | Sí | `origin -> https://github.com/titooDiaz/RUMORA.git` |
| Código existente | Ninguno | Proyecto listo para inicialización estructurada desde cero |

---

## 2. Sistema Operativo y Hardware Base

- **SO:** Linux Mint 22.3 (`zena`, basado en Ubuntu 24.04 LTS)
- **Kernel:** `7.0.0-38-generic` (`x86_64`)
- **Arquitectura:** 64-bit x86_64

---

## 3. Diagnóstico de Herramientas y SDKs (0.5 – 0.13)

| Componente | Estado | Versión / Ruta | Acción Requerida |
|---|---|---|---|
| **Flutter SDK** | ❌ No instalado | No encontrado en `PATH`, `/opt`, `/snap` ni `$HOME` | Instalar Flutter SDK (canal `stable`, gratuito/open-source) en `$HOME/development/flutter` o verificar instalación antes de Fase 1.5 |
| **Dart SDK** | ❌ No instalado | Se incluye dentro de Flutter SDK | Se resuelve automáticamente al instalar Flutter SDK |
| **Node.js** | ✅ Instalado | `v24.21.0` (`/home/jorge/.nvm/versions/node/v24.21.0/bin/node`) | Listo para Cloudflare Workers, Vitest y Admin React |
| **npm** | ✅ Instalado | `11.19.0` (`/home/jorge/.nvm/versions/node/v24.21.0/bin/npm`) | Listo |
| **Wrangler (Cloudflare CLI)** | ⚠️ No global | No instalado globalmente | Instalar como `devDependency` local en `backend/` (`npm install -D wrangler`) para reproducibilidad |
| **Java (JDK)** | ✅ Instalado | OpenJDK `17.0.20.1` (`/usr/bin/java`) | Compatible con Android Gradle Plugin y Flutter Android |
| **Android Studio** | ✅ Instalado | `/opt/android-studio` | Disponible en el host (incluye JBR) |
| **Android SDK** | ⚠️ Instalado sin `PATH`/`cmdline-tools` | `/home/jorge/Android/Sdk` (`platforms/android-37.0`, `build-tools/36.0.0`, `platform-tools`, `emulator`, `licenses`) | Exportar `ANDROID_HOME=/home/jorge/Android/Sdk`; verificar si Flutter requiere `platform` API 35/36 o `cmdline-tools` |
| **Gradle** | ✅ Caché local | Gradle Wrapper `gradle-9.1.0-bin` en `/home/jorge/.gradle/wrapper/dists` | Flutter genera su propio `gradlew` en `mobile/android/` |
| **ADB / Emuladores** | ✅ Disponible | `adb` operativo; AVD detectado: `Medium_Phone_API_37.0`; 0 dispositivos físicos conectados | Listo para pruebas en emulador Android |
| **Python 3** | ✅ Instalado | `Python 3.12.3` | Útil para scripts de verificación/auditoría |
| **Entorno iOS (macOS / Xcode / CocoaPods)** | ❌ No disponible (Linux) | Host Linux — `xcodebuild` y `pod` no existen en Linux | Configurar proyecto iOS completo en `mobile/ios/` y validar compilación iOS mediante CI macOS (GitHub Actions / Codemagic) |

---

## 4. Errores y Brechas Detectadas (0.13)

1. **Flutter/Dart ausente:** Bloquea la ejecución local de `flutter create`, `flutter analyze`, `flutter test` y `flutter build apk/aab` hasta instalar Flutter SDK.
2. **Variables de entorno Android no exportadas:** `ANDROID_HOME`, `ANDROID_SDK_ROOT` y `JAVA_HOME` están vacías en el entorno shell por defecto.
3. **Ausencia de `cmdline-tools` en Android SDK:** Puede impedir ejecutar `flutter doctor --android-licenses` automáticamente si faltan licencias de nuevos paquetes SDK.
4. **Sin entorno macOS local:** No es posible compilar ni firmar binarios `.ipa` localmente en Linux; se documenta estrategia formal en `PLATFORM_COMPATIBILITY.md`.
5. **Imagen de referencia visual:** El prompt hace referencia a una guía visual tipo Aston University (sin copiar marca ni textos), pero no se encontró un archivo de imagen adjunto en el repositorio; se aplicarán estrictamente las especificaciones y paleta definidas en la Parte III del Prompt Maestro (`#28C9B9`, `#B8F5E9`, `#FFFFFF`, `#F7FAFA`, `#20252A`, `#849197`, `#E9EEEE`, `#F3A58E`, cabecera con degradado, tarjetas blancas redondeadas y barra inferior con botón circular turquesa).
6. **`.gitignore` inicial solo cubre Android/Gradle:** Debe ampliarse para cubrir Flutter/Dart, Node.js, Wrangler/D1 local, Vite/React, archivos `.env`, secretos y certificados iOS/Android.

---

## 5. Dependencias Externas Requeridas para Producción (Intervención Humana)

El desarrollo local y pruebas integrales pueden completarse sin credenciales de producción. Para despliegue real a producción se requerirá que el propietario aporte:
1. Cuenta de Cloudflare + `wrangler login` (y decisión explícita respecto a R2, que requiere método de pago registrado aunque tenga capa gratuita).
2. Proyecto en Google Cloud Console con Client IDs de OAuth 2.0 (Web, Android con SHA-1, iOS con Bundle ID).
3. Proyecto en Firebase (plan Spark gratuito) para FCM (`google-services.json`, `GoogleService-Info.plist` y clave de cuenta de servicio para HTTP v1).
4. Cuentas de desarrollador para tiendas (Google Play \$25 USD pago único; Apple Developer \$99 USD/año) cuando se decida publicar.
5. Secreto de bootstrap (`ADMIN_BOOTSTRAP_SECRET`) para asignar de forma segura el rol `super_admin` a la cuenta autenticada `miguelitodiaz169`.

---

## 6. Estado de la Fase 0

**Estado:** `APROBADA` (diagnóstico completo y documentado).
