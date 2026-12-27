import { NextRequest } from 'next/server';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { adminAuth } from '@/lib/firebase/admin';
import { parseServiceAccountEnv } from '@/lib/firebase/service-account';
import { exchangeGlimsIdentity, isGlimsLoginOrigin } from '@/lib/glims/rearvy-identity';
import { checkPublicApiRateLimit } from '@/lib/developer/public-api-rate-limit';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const reply = (body: object, status = 200) => Response.json(body, { status, headers });

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin') ?? '';
  // Only the first-party Rearvy login window may call this endpoint.
  if (origin !== request.nextUrl.origin || !isGlimsLoginOrigin(origin, request.nextUrl.origin, '', process.env.NODE_ENV !== 'production')) {
    return reply({ error: 'Invalid login origin.' }, 403);
  }
  const bearer = request.headers.get('authorization')?.match(/^Bearer ([^\s]{1,8192})$/)?.[1];
  if (!bearer) return reply({ error: 'Sign in to Rearvy first.' }, 401);
  let identity;
  try { identity = await adminAuth.verifyIdToken(bearer, true); }
  catch { return reply({ error: 'Your Rearvy session expired. Sign in again.' }, 401); }
  const rate = await checkPublicApiRateLimit('glims-rearvy:' + identity.uid, 'write');
  if (!rate.success) return reply({ error: 'Too many attempts. Try again shortly.' }, 429);
  const raw = process.env.GLIMS_FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return reply({ error: 'Rearvy login for Glims is awaiting server configuration.' }, 503);
  try {
    const account = parseServiceAccountEnv(raw);
    if (account.projectId !== (process.env.GLIMS_FIREBASE_PROJECT_ID || 'glims-434bc')) {
      return reply({ error: 'Rearvy login for Glims is awaiting server configuration.' }, 503);
    }
    const app = getApps().find(item => item.name === 'glims-login') ?? initializeApp({ credential: cert(account), projectId: account.projectId }, 'glims-login');
    return reply(await exchangeGlimsIdentity(getAuth(app), identity));
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.startsWith('Verify your Rearvy') || message.startsWith('This email already') || message.startsWith('This Glims account')) {
      return reply({ error: message }, 403);
    }
    return reply({ error: 'Rearvy login could not be completed. Please try again later.' }, 503);
  }
}
