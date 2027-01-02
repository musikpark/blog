import { createRemoteJWKSet, jwtVerify } from 'jose';
export function accessVerifier(env, createKeys = createRemoteJWKSet) {
  const { CF_ACCESS_TEAM: team, FIT_ACCESS_AUD: owner } = env;
  const email = env.CF_ACCESS_EMAIL?.trim().toLowerCase();
  const validAud = (a) => /^[a-f0-9]{64}$/.test(a ?? '');
  if (
    !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team ?? '') ||
    !validAud(owner) ||
    !email
  )
    return async () => false;
  const issuer = 'https://' + team;
  const keys = createKeys(new URL(issuer + '/cdn-cgi/access/certs'), { timeoutDuration: 5000 });
  return async (token, hook, link) => {
    const audience = link?.audience;
    const clientId = link?.client;
    if (!token || (hook && (!validAud(audience) || audience === owner || !clientId))) return false;
    try {
      const { payload: p } = await jwtVerify(token, keys, {
        issuer,
        audience: hook ? audience : owner,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'sub'],
      });
      return (
        p.type === 'app' &&
        (hook
          ? p.sub === '' && p.common_name === clientId
          : typeof p.sub === 'string' &&
            !!p.sub &&
            typeof p.email === 'string' &&
            p.email.toLowerCase() === email)
      );
    } catch {
      return false;
    }
  };
}
