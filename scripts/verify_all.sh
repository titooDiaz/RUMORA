#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FLUTTER_BIN="${FLUTTER_BIN:-$(command -v flutter || true)}"
if [ -n "$FLUTTER_BIN" ] && ! command -v "$FLUTTER_BIN" >/dev/null 2>&1; then
  FLUTTER_BIN=""
fi

echo "==> [1/3] Firebase Functions Typecheck & Tests"
npm --prefix "$ROOT_DIR/backend" run typecheck
npm --prefix "$ROOT_DIR/backend" test

echo "==> [2/3] Admin Panel Typecheck & Production Build (React + TS)"
(
  cd "$ROOT_DIR/admin"
  VITE_FIREBASE_API_KEY="${VITE_FIREBASE_API_KEY:-ci-placeholder}" \
  VITE_FIREBASE_AUTH_DOMAIN="${VITE_FIREBASE_AUTH_DOMAIN:-rumora-ae053.firebaseapp.com}" \
  VITE_FIREBASE_PROJECT_ID="${VITE_FIREBASE_PROJECT_ID:-rumora-ae053}" \
  VITE_FIREBASE_APP_ID="${VITE_FIREBASE_APP_ID:-1:269749108907:web:ci-placeholder}" \
    npm run build
)

if [ -n "$FLUTTER_BIN" ] && [ -d "$ROOT_DIR/mobile" ]; then
  echo "==> [3/3] Flutter Analyze & Tests (Android + iOS shared codebase)"
  (cd "$ROOT_DIR/mobile" && "$FLUTTER_BIN" analyze --no-fatal-infos && "$FLUTTER_BIN" test)
else
  echo "==> [3/3] Flutter SDK no encontrado en PATH; omitiendo verificación móvil local."
fi

echo "✅ Verificación integral completada."
