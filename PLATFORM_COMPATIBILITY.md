# RUMORA — Compatibilidad y Estrategia Multiplataforma (FASE 0.5)

**Última actualización:** 2026-12-08  
**Plataformas objetivo:** Android (API 24+ / Android 7.0+) e iOS (iOS 14.0+)  
**Framework único:** Flutter + Dart (código compartido 100% para UI, lógica de negocio, estado y networking)

---

## 1. Validación del Entorno Multiplataforma

| Dimensión | Android | iOS |
|---|---|---|
| **Base de código móvil** | `mobile/` (Flutter) | `mobile/` (Flutter, misma base) |
| **Compilación local en Linux** | ✅ Soportada (`flutter build apk` / `appbundle`) | ❌ No soportada en Linux (requiere macOS + Xcode) |
| **Pruebas unitarias y de widgets** | ✅ Locales (`flutter test`) | ✅ Compartidas vía `flutter test` (lógica + widgets agnósticos) |
| **Emulador / Simulador local** | ✅ AVD disponible (`Medium_Phone_API_37.0`) | ❌ Simulador iOS requiere macOS |
| **Dispositivo físico conectado** | Ninguno al momento de la auditoría (`adb devices` vacío) | Ninguno |
| **Configuración nativa en repo** | `mobile/android/` (`AndroidManifest.xml`, `build.gradle.kts`, permisos, FCM, Google Sign-In) | `mobile/ios/` (`Info.plist`, `Podfile`, permisos, URL schemes OAuth, APNs/FCM) |

---

## 2. Limitaciones Técnicas de Desarrollar iOS en Linux

1. **Xcode y Apple SDK:** `xcodebuild`, `simctl` y el compilador Swift/Objective-C para targets iOS solo se ejecutan oficialmente sobre macOS.
2. **CocoaPods:** La resolución y compilación de pods nativos (`pod install`) requiere macOS/Xcode para compilar los frameworks de iOS.
3. **Firma y empaquetado `.ipa`:** La generación de un `.ipa` firmado para TestFlight o App Store requiere certificados de distribución de Apple Developer y perfiles de aprovisionamiento (`.mobileprovision`) ejecutados en macOS.
4. **Política de honestidad técnica:** Ninguna tarea ni informe declarará a iOS como "compilado" o "validado en dispositivo" a menos que el build haya corrido realmente en un runner macOS/Xcode. En Linux se valida toda la capa Dart/Flutter compartida, los archivos de configuración iOS y la paridad de código/permisos.

---

## 3. Estrategia de Compilación y CI Gratuita para iOS

Se verificaron las cuotas gratuitas oficiales vigentes (diciembre 2026):

### Opción A (Recomendada principal): GitHub Actions (`macos-latest`)
- **Repositorios públicos:** Minutos **gratuitos e ilimitados** en runners estándar de GitHub (incluyendo `macos-latest` Apple Silicon).
- **Repositorios privados (Plan Free):** Crédito mensual equivalente a ~2,000 minutos Linux o **~193–200 minutos macOS/mes** (multiplicador 10x sobre minutos macOS).
- **Concurrencia:** Hasta 5 jobs macOS concurrentes en plan gratuito.
- **Uso en RUMORA:** Se incluye el workflow `.github/workflows/ci.yml` con:
  - Job `backend-and-admin` en `ubuntu-latest` (migraciones D1, tests Vitest, build React Admin).
  - Job `mobile-android` en `ubuntu-latest` (`flutter analyze`, `flutter test`, `flutter build apk --debug`).
  - Job `mobile-ios` en `macos-latest` (`flutter pub get`, `pod install`, `flutter build ios --no-codesign --debug`) activable en push a `main` o manualmente (`workflow_dispatch`) para cuidar los minutos si el repo es privado.

### Opción B (Complementaria): Codemagic (Plan Free personal)
- **Cuota gratuita:** **500 minutos/mes** en Mac mini M2 (8 cores, 12 GB RAM).
- **Restricciones:** Cuenta personal individual, 1 build concurrente; excedente a \$0.095/min (NO habilitar facturación automática).
- **Uso en RUMORA:** Útil cuando se requiera compilar y firmar `.ipa` hacia TestFlight si el repositorio es privado y los 200 min/mes de GitHub Actions no alcanzan.

---

## 4. Paridad Funcional Android / iOS (Diseño desde el Día 1 y Auditoría FASE 20.5)

| Área | Implementación Android | Implementación iOS | Estado Paridad |
|---|---|---|---|
| **25 Pantallas UI** | Base Flutter única (`mobile/lib/`) | Base Flutter única (`mobile/lib/`) | ✅ 100% compartida |
| **Navegación y gestos** | GoRouter + `FadeUpwardsPageTransitionsBuilder` + `SafeArea` | GoRouter + `CupertinoPageTransitionsBuilder` (swipe-back nativo) + `SafeArea` | ✅ Paridad completa |
| **Autenticación Google** | `google_sign_in` + verificación server-side en Worker | `google_sign_in` + `REVERSED_CLIENT_ID` en `Info.plist` + verificación server-side | ✅ Código listo (requiere Client IDs prod) |
| **Ubicación opcional** | `ACCESS_COARSE_LOCATION` (sin `ACCESS_BACKGROUND_LOCATION`) + selector manual | `NSLocationWhenInUseUsageDescription` (sin `Always`) + selector manual | ✅ Paridad completa |
| **Cámara / Galería** | `image_picker` (compresión 72% + máx. 1280px + strip EXIF) | `image_picker` + `NSPhotoLibraryUsageDescription` / `NSCameraUsageDescription` | ✅ Paridad completa |
| **Notificaciones Push** | `POST_NOTIFICATIONS` + registro token FCM `platform: android` | `UIBackgroundModes: remote-notification` + registro token FCM `platform: ios` | ✅ Backend + Cliente listos (requiere Firebase prod) |
| **Mapas** | `flutter_map` + OpenStreetMap/OpenFreeMap + atribución visible + k-anonimato | `flutter_map` + OpenStreetMap/OpenFreeMap + atribución visible + k-anonimato | ✅ Paridad 100% Dart |
| **Almacenamiento seguro** | `flutter_secure_storage` (EncryptedSharedPreferences / Keystore) | `flutter_secure_storage` (iOS Keychain) | ✅ Paridad completa |
| **Compilación verificada** | Compilación APK/AAB ejecutada localmente en Linux | Verificación `flutter build ios --release --no-codesign` definida en `.github/workflows/ci.yml` (`macos-latest`) | ⚠️ iOS requiere runner macOS/Xcode |

---

## 5. Costos Inevitables de Publicación en Tiendas (Informativo)

El desarrollo, pruebas y backend tienen un costo de **0 COP**. La publicación oficial en tiendas de aplicaciones conlleva tarifas de terceros inevitables (verificadas en documentación oficial):

- **Google Play Console:** US\$25 (pago único de por vida).
- **Apple Developer Program:** US\$99/año (suscripción anual requerida para App Store y TestFlight).
- **Alternativa inicial a costo 0 COP para pruebas cerradas Android:** Distribución directa de APK firmado para testers locales en Bucaramanga/UIS antes de pagar Google Play.
