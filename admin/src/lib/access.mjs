import { createRemoteJWKSet, jwtVerify } from 'jose';

export const webHost = 'admin.musik.gallery';

// Only use keys from the configured team. Reuse the JWKS cache across requests.
export function createAccessCheck(env, makeKeys = createRemoteJWKSet) {
  const team = env.CF_ACCESS_TEAM?.trim().toLowerCase();
  const audience = env.CF_ACCESS_AUD?.trim();
  const owner = env.CF_ACCESS_EMAIL?.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(team ?? '') ||
      !/^[a-f0-9]{64}$/.test(audience ?? '') || !/^[^@\s]+@[^@\s]+$/.test(owner ?? '')) {
    throw new Error('Check CF_ACCESS_TEAM, CF_ACCESS_AUD and CF_ACCESS_EMAIL.');
  }
  const issuer = 'https://' + team;
  const keys = makeKeys(new URL(issuer + '/cdn-cgi/access/certs'), { timeoutDuration: 5000 });
  return async (headers) => {
    const token = headers.get('cf-access-jwt-assertion');
    if (!token) return false;
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'sub', 'email'],
      });
      return payload.type === 'app' && typeof payload.sub === 'string' && !!payload.sub &&
        typeof payload.email === 'string' && payload.email.toLowerCase() === owner;
    } catch {
      return false;
    }
  };
}
