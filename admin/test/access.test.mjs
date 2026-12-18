import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { createAccessCheck } from '../src/lib/access.mjs';

const env = {
  CF_ACCESS_TEAM: 'team.cloudflareaccess.com',
  CF_ACCESS_AUD: 'a'.repeat(64),
  CF_ACCESS_EMAIL: 'owner@example.org',
};

test('web access needs a trusted team domain, application and owner', () => {
  for (const key of Object.keys(env)) {
    assert.throws(() => createAccessCheck({ ...env, [key]: '' }));
  }
  assert.throws(() => createAccessCheck({ ...env, CF_ACCESS_TEAM: 'team.cloudflareaccess.com.example.org' }));
});

test('only a valid Access application token for the owner grants access', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const check = createAccessCheck(env, url => {
    assert.equal(url.href, 'https://team.cloudflareaccess.com/cdn-cgi/access/certs');
    return async () => publicKey;
  });
  const claims = {
    iss: 'https://' + env.CF_ACCESS_TEAM, aud: [env.CF_ACCESS_AUD],
    exp: Math.floor(Date.now() / 1000) + 600, sub: 'user', type: 'app', email: 'Owner@example.org',
  };
  const headers = new Headers({ 'cf-access-authenticated-user-email': env.CF_ACCESS_EMAIL });
  assert.equal(await check(headers), false);
  async function verify(changes, key = privateKey) {
    const token = await new SignJWT({ ...claims, ...changes }).setProtectedHeader({ alg: 'RS256' }).sign(key);
    headers.set('cf-access-jwt-assertion', token);
    return check(headers);
  }
  assert.equal(await verify({}), true);
  for (const change of [
    { email: 'other@example.org' }, { aud: 'other' }, { iss: 'https://other.cloudflareaccess.com' },
    { exp: 1 }, { exp: undefined }, { type: 'org' }, { sub: '' },
  ]) assert.equal(await verify(change), false);
  assert.equal(await verify({}, (await generateKeyPair('RS256')).privateKey), false);
});
