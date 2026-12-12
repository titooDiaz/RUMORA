import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';
import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { getRequestListener } from '@hono/node-server';
import { createFirebaseApp } from './firebase-app';
import { createFirebaseOperationsRoutes } from './firebase-operations-routes';
import { createFirebaseSocialRoutes } from './firebase-social-routes';
import { createFirebaseNotificationService } from './firebase-notifications';
import {
  createFirestoreLocationStore,
  createFirestoreNotificationStore,
  createFirestoreContentStore,
  createFirestoreUserStore,
} from './firebase-store';

const firebaseApp = getApps()[0] || initializeApp();
const firestore = getFirestore(firebaseApp);
const notificationService = createFirebaseNotificationService(
  firestore,
  getMessaging(firebaseApp)
);
const adminBootstrapSecret = defineSecret('ADMIN_BOOTSTRAP_SECRET');
const analyticsSalt = defineSecret('ANALYTICS_SALT');
const apiApp = createFirebaseApp({
  verifyIdToken: async (token) => {
    const decoded = await getAuth(firebaseApp).verifyIdToken(token, true);
    return {
      uid: decoded.uid,
      email: decoded.email,
      email_verified: decoded.email_verified,
      name: decoded.name,
      picture: decoded.picture,
    };
  },
  users: createFirestoreUserStore(firestore),
  locations: createFirestoreLocationStore(firestore),
  notifications: createFirestoreNotificationStore(firestore),
  notificationService,
  content: createFirestoreContentStore(
    firestore,
    getStorage(firebaseApp).bucket(),
    () => analyticsSalt.value()
  ),
  authAdmin: {
    revokeRefreshTokens: (uid) => getAuth(firebaseApp).revokeRefreshTokens(uid),
    deleteUser: async (uid) => {
      await getAuth(firebaseApp).deleteUser(uid);
    },
  },
  corsOrigins: process.env.CORS_ORIGINS,
  analyticsSalt: () => analyticsSalt.value(),
  environment: process.env.FUNCTIONS_EMULATOR === 'true' ? 'development' : 'production',
  apiVersion: '1.0.0',
});
apiApp.route('/api/v1', createFirebaseSocialRoutes(firestore, notificationService));
apiApp.route(
  '/api/v1',
  createFirebaseOperationsRoutes(firestore, notificationService, {
    adminBootstrapSecret: () => adminBootstrapSecret.value(),
    analyticsSalt: () => analyticsSalt.value(),
  })
);

export const api = onRequest(
  { region: 'us-central1', secrets: [adminBootstrapSecret, analyticsSalt] },
  getRequestListener(apiApp.fetch)
);
