import assert from 'node:assert/strict';
import test from 'node:test';
import type { Auth, DecodedIdToken } from 'firebase-admin/auth';
import { exchangeGlimsIdentity, isGlimsLoginOrigin } from './rearvy-identity';

const identity = { uid: 'rearvy-user', iss: 'https://securetoken.google.com/rearvy', email: 'person@example.test', email_verified: true } as DecodedIdToken;
const missing = () => Object.assign(new Error('Missing'), { code: 'auth/user-not-found' });
function mockAuth(overrides: object = {}) {
  return {
    getUser: async () => { throw missing(); },
    getUserByEmail: async () => { throw missing(); },
    createUser: async (record: object) => ({ ...record, disabled: false }),
    createCustomToken: async (uid: string) => 'token:' + uid,
    ...overrides,
  } as unknown as Pick<Auth, 'getUser' | 'getUserByEmail' | 'createUser' | 'createCustomToken'>;
}

test('Glims refuses unverified Rearvy identities before touching accounts', async () => {
  await assert.rejects(exchangeGlimsIdentity(mockAuth({ getUser: () => assert.fail('must not query') }), { ...identity, email_verified: false }), /Verify your Rearvy/);
});
test('Glims creates a stable separate identity and does not use the Rearvy UID directly', async () => {
  const first = await exchangeGlimsIdentity(mockAuth(), identity);
  const second = await exchangeGlimsIdentity(mockAuth(), identity);
  assert.equal(first.customToken, second.customToken);
  assert.match(first.customToken, /^token:rearvy_[a-f0-9]{64}$/);
  assert.notEqual((await exchangeGlimsIdentity(mockAuth(), { ...identity, iss: 'another-project' })).customToken, first.customToken);
});
test('matching email never silently links another Glims account', async () => {
  await assert.rejects(exchangeGlimsIdentity(mockAuth({ getUserByEmail: async () => ({ uid: 'google-user' }) }), identity), /original sign-in method/);
});
test('disabled Glims users cannot receive a login token', async () => {
  await assert.rejects(exchangeGlimsIdentity(mockAuth({ getUser: async () => ({ disabled: true }), createCustomToken: () => assert.fail('must not mint') }), identity), /disabled/);
});
test('handoff origins require exact allowlisted origins and local origins stay development-only', () => {
  assert.equal(isGlimsLoginOrigin('https://rearvy.com', 'https://rearvy.com'), true);
  assert.equal(isGlimsLoginOrigin('https://www.rearvy.com', 'https://www.rearvy.com'), true);
  assert.equal(isGlimsLoginOrigin('https://glims-web-434bc.web.app', 'https://www.rearvy.com'), true);
  for (const bad of ['https://rearvy.com.evil.test', 'https://rearvy.com/path', 'https://evil.test', 'null', 'http://localhost:3000']) assert.equal(isGlimsLoginOrigin(bad, 'https://rearvy.com'), false);
  assert.equal(isGlimsLoginOrigin('http://localhost:3000', 'http://localhost:3000', '', true), true);
  assert.equal(isGlimsLoginOrigin('https://glims-web.vercel.app', 'https://rearvy.com', 'https://glims-web.vercel.app'), true);
});
