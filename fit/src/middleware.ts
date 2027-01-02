import { defineMiddleware } from 'astro:middleware';
import { accessVerifier } from './lib/access.mjs';
import { store } from './lib/store.mjs';
import { scaleLink } from './lib/link.mjs';
const verify = accessVerifier(process.env);
export const onRequest = defineMiddleware(async (context, next) => {
  if (context.isPrerendered && context.url.pathname === '/fonts.css') return next();
  const {url, request, clientAddress} = context;
  const h = request.headers,
    hook = url.pathname === '/sync/openscale/';
  const link = hook ? scaleLink(store()) : null;
  const local =
    import.meta.env.DEV &&
    process.env.FIT_LOCAL === '1' &&
    url.origin === 'http://127.0.0.1:4383' &&
    ['127.0.0.1', '::ffff:127.0.0.1'].includes(clientAddress) &&
    !h.has('x-forwarded-for') &&
    !hook;
  const deny = () =>
    new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'no-store' } });
  if (
    h.get('host') !== url.host ||
    (!local &&
      (url.origin !== 'https://fit.musik.gallery' ||
        !(await verify(h.get('cf-access-jwt-assertion'), hook, link))))
  )
    return deny();
  if (hook) {
    if (!link || request.method !== 'POST') return deny();
    Object.assign(context.locals, { scaleLink: link });
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    if (!hook && h.get('origin') !== url.origin) return deny();
    const type = (h.get('content-type') || '').split(';',1)[0].trim().toLowerCase();
    if (type !== 'application/json') return deny();
    if (Number(h.get('content-length')) > (hook ? 8388608 : 1048576)) return new Response(null, { status: 413 });
  }
  const response = await next();
  const headers = response.headers;
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  headers.set(
    'Content-Security-Policy',
    "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
  );
  return response;
});
