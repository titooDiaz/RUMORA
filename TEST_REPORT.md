# RUMORA — Informe de Pruebas Integrales (FASE 23 y FASE 24.5)

**Fecha de ejecución:** 2026-12-08  
**Entorno:** Linux Mint 22.3 (`x86_64`), Node `v24.21.0`, OpenJDK `17.0.20.1`, Flutter `3.50.2` (Dart `3.14.2`), Wrangler `3.114.17`, Android SDK (`platforms` 34/35/36/37, `build-tools` 36.0.0, NDK `28.2.13676358`)

---

## 1. Resumen Ejecutivo de Verificaciones Ejecutadas

| Suite | Comando Ejecutado | Resultado | Evidencia |
|---|---|---|---|
| **Migraciones SQLite desde DB vacía** | `python3 sqlite3` + `CI=true npm --prefix backend run db:migrate:local` | ✅ **PASS** | 34 tablas, 43 ubicaciones Bucaramanga/Metro/UIS, 89 comandos ejecutados vía `wrangler d1 migrations apply --local` (`0001 ✅`, `0002 ✅`) |
| **Backend TypeScript Check** | `npm --prefix backend run typecheck` | ✅ **PASS** | 0 errores de tipado en 17 módulos y middleware |
| **Backend Pruebas Unitarias** | `npm --prefix backend test` (`tests/unit.test.ts`) | ✅ **7 / 7 PASS** | Analizador contextual de daño, validación magic bytes + strip EXIF JPEG, motor de recomendaciones geográficas y diversidad |
| **Backend Integración y Seguridad** | `npm --prefix backend test` (`tests/integration-and-security.test.ts`) | ✅ **6 / 6 PASS** | Auth/OAuth, rotación y detección reuso de tokens, dev-login 403 en prod, Ley 1581 borrado, ubicación sin GPS, anonimato estricto en posts/comentarios/búsqueda/perfil/moderación comunitaria, comunidades privadas y solicitudes, encuestas, reacciones deduplicadas, mapa k-anónimo (`k>=3`), bootstrap único `miguelitodiaz169`, publicidad nativa cada 8–12 posts, balance financiero separado (`estimated/invoiced/collected` + mano de obra), R2 EXIF strip, tendencias, preferencias notificaciones, apelaciones y bloqueos |
| **Panel Administrativo Web** | `npm --prefix admin run build` | ✅ **PASS** | `tsc -b && vite build` sin errores, 0 vulnerabilidades npm, bundle `dist/assets/index-*.js` (51.06 KB gzip) |
| **Flutter Static Analysis** | `flutter analyze --no-fatal-infos` | ✅ **PASS** | 0 errores, 0 advertencias en 25 pantallas, GoRouter, Riverpod, Dio y widgets |
| **Flutter Unit & Widget Tests** | `flutter test` (`mobile/test/widget_test.dart`) | ✅ **5 / 5 PASS** | `PublicAuthor`, `RumoraUser` RBAC desde backend, `WelcomeScreen` (regresión corregida), `RumoraPostCard` + `RumoraPollWidget`, `RumoraAdCard` |
| **Android APK Debug** | `flutter build apk --debug` | ✅ **PASS** | Generado y verificado ZIP válido: `mobile/build/app/outputs/flutter-apk/app-debug.apk` (154 MB) |
| **Android APK Release** | `flutter build apk --release` | ✅ **PASS** | Generado con exit code 0 en 16.4s: `mobile/build/app/outputs/flutter-apk/app-release.apk` (55.0 MB) |
| **Android AAB Release** | `flutter build appbundle --release` | ⚠️ **Generado con aviso de strip** | Generado y verificado ZIP válido: `mobile/build/app/outputs/bundle/release/app-release.aab` (52 MB); Flutter reportó aviso de strip de símbolos nativos con NDK 28.2 (pendiente firma keystore de release para Play Store) |
| **Compilación iOS (.ipa)** | Requiere macOS + Xcode | ⚠️ **NO EJECUTABLE EN LINUX** | Proyecto `mobile/ios/` configurado (`Info.plist`, permisos, `Runner.xcodeproj`) y workflow `.github/workflows/ci.yml` (`macos-latest`) listo para ejecutar en macOS |

---

## 2. Regresión Detectada y Corregida

- **Hallazgo:** `WelcomeScreen` falló el widget test inicial con `RenderFlex overflowed by 19 pixels on the bottom` en viewport compacto (`800x600`).
- **Corrección:** Se reemplazó `Column + Spacer` por `ListView` dentro de `SafeArea` en `mobile/lib/features/auth/presentation/auth_screens.dart`.
- **Verificación posterior:** `flutter test` pasó **5 / 5** sin errores de layout.
