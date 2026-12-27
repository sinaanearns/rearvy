import { createHash } from 'node:crypto';
import type { Auth, DecodedIdToken } from 'firebase-admin/auth';

/** No automatic email linking: an existing account must use its original login. */
export async function exchangeGlimsIdentity(auth: Pick<Auth, 'getUser' | 'getUserByEmail' | 'createUser' | 'createCustomToken'>, identity: DecodedIdToken) {
  if (!identity.email || identity.email_verified !== true) {
    throw new Error('Verify your Rearvy email address before signing in to Glims.');
  }
  const uid = 'rearvy_' + createHash('sha256').update(identity.iss + ':' + identity.uid).digest('hex');
  let user;
  try { user = await auth.getUser(uid); }
  catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
    try {
      const existing = await auth.getUserByEmail(identity.email);
      if (existing.uid !== uid) throw new Error('This email already has a Glims account. Use its original sign-in method.');
      user = existing;
    } catch (lookupError) {
      if ((lookupError as { code?: string }).code !== 'auth/user-not-found') throw lookupError;
      try {
        user = await auth.createUser({ uid, email: identity.email, emailVerified: true });
      } catch (createError) {
        // Concurrent login for the same subject is safe; never adopt another UID.
        if ((createError as { code?: string }).code !== 'auth/uid-already-exists') throw createError;
        user = await auth.getUser(uid);
      }
    }
  }
  if (user.disabled) throw new Error('This Glims account is disabled. Contact support.');
  const customToken = await auth.createCustomToken(uid);
  return { customToken, email: user.email ?? identity.email };
}

export function isGlimsLoginOrigin(origin: string, serverOrigin: string, configuredOrigins = '', development = false) {
  try {
    const url = new URL(origin);
    if (url.origin !== origin) return false;
    const trusted = new Set([
      'https://rearvy.com',
      'https://www.rearvy.com',
      'https://glims-web-434bc.web.app',
      'https://glims-434bc.web.app',
      ...configuredOrigins.split(',').map(v => v.trim()).filter(Boolean),
    ]);
    if (development) trusted.add(serverOrigin);
    return trusted.has(origin) && (url.protocol === 'https:' || (development && ['localhost', '127.0.0.1'].includes(url.hostname)));
  } catch { return false; }
}
