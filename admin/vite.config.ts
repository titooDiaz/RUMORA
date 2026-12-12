import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, '.', '');
  if (command === 'build') {
    const required = [
      'VITE_FIREBASE_API_KEY',
      'VITE_FIREBASE_AUTH_DOMAIN',
      'VITE_FIREBASE_APP_ID',
    ];
    const missing = required.filter((key) => !env[key]);
    if (missing.length > 0) {
      throw new Error(
        `Missing Firebase web config: ${missing.join(', ')}. ` +
          'Set these VITE_FIREBASE_* values before building Hosting.',
      );
    }
  }

  return {
    plugins: [react()],
    server: { port: 5173 },
  };
});
