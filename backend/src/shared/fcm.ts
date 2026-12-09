import type { Env } from '../types';
import { base64UrlEncode } from './crypto';

const encoder = new TextEncoder();

export interface FcmMessagePayload {
  tokens: string[];
  title: string;
  body: string;
  data?: Record<string, string>;
  silent?: boolean;
}

export interface FcmSendResult {
  sent: number;
  failedTokens: string[];
  skippedReason?: string;
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getGoogleAccessToken(clientEmail: string, privateKeyPem: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claim = base64UrlEncode(
    encoder.encode(
      JSON.stringify({
        iss: clientEmail,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      })
    )
  );

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(`${header}.${claim}`));
  const jwt = `${header}.${claim}.${base64UrlEncode(new Uint8Array(sig))}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });

  if (!res.ok) {
    throw new Error(`FCM OAuth token exchange failed: ${res.status}`);
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

/**
 * Sends push notifications via Firebase Cloud Messaging HTTP v1 API (Spark free plan).
 * Gracefully no-ops in local/test environments without FCM credentials while recording in-app notifications.
 */
export async function sendFcmNotifications(
  env: Env,
  payload: FcmMessagePayload
): Promise<FcmSendResult> {
  if (!payload.tokens.length) {
    return { sent: 0, failedTokens: [], skippedReason: 'no_tokens' };
  }
  if (!env.FCM_PROJECT_ID || !env.FCM_CLIENT_EMAIL || !env.FCM_PRIVATE_KEY) {
    return { sent: 0, failedTokens: [], skippedReason: 'fcm_credentials_not_configured' };
  }

  let accessToken: string;
  try {
    accessToken = await getGoogleAccessToken(env.FCM_CLIENT_EMAIL, env.FCM_PRIVATE_KEY);
  } catch {
    return { sent: 0, failedTokens: [], skippedReason: 'oauth_error' };
  }

  let sent = 0;
  const failedTokens: string[] = [];
  const url = `https://fcm.googleapis.com/v1/projects/${env.FCM_PROJECT_ID}/messages:send`;

  for (const token of payload.tokens) {
    const message: Record<string, unknown> = {
      token,
      data: payload.data ?? {},
    };
    if (!payload.silent) {
      message.notification = { title: payload.title, body: payload.body };
      message.android = { priority: 'high' };
      message.apns = { payload: { aps: { sound: 'default' } } };
    } else {
      message.apns = { payload: { aps: { 'content-available': 1 } } };
    }

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ message }),
      });

      if (resp.ok) {
        sent++;
      } else {
        const bodyText = await resp.text();
        if (resp.status === 404 || bodyText.includes('UNREGISTERED') || bodyText.includes('INVALID_ARGUMENT')) {
          failedTokens.push(token);
        }
      }
    } catch {
      // transient error; keep token active
    }
  }

  return { sent, failedTokens };
}
