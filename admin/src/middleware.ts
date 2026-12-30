import { defineMiddleware } from 'astro:middleware';
import { createAccessCheck, webHost } from './lib/access.mjs';

const access = process.env.MUSIK_ACCESS === '1' ? createAccessCheck(process.env) : null;
const origin = access ? 'https://' + webHost : 'http://127.0.0.1:' + (process.env.PORT || '4380');

export const onRequest = defineMiddleware(async (context, next) => {
  const { url, request, session } = context;
  // Only static stylesheets are rendered at build time, without a session.
  if (context.isPrerendered && ['/fonts.css', '/live-code.css'].includes(url.pathname)) return next();
  const api = url.pathname.startsWith('/api/') || url.pathname === '/preview/';
  const login = url.pathname === '/login/';
  const writing = !['GET', 'HEAD'].includes(request.method);
  if (url.origin !== origin || request.headers.get('host') !== url.host ||
      (writing && request.headers.get('origin') !== origin)) {
    return new Response('Forbidden', { status: 403 });
  }
  // Nginx calls this endpoint before serving any personal page or asset.
  // Never authorize it with a local editor session.
  if (url.pathname === '/api/verify-access/') {
    const allowed = access && request.method === 'GET' && await access(request.headers);
    return new Response(null, { status: allowed ? 204 : 403, headers: { 'Cache-Control': 'no-store' } });
  }
  // In web mode local keys and session cookies never grant access.
  if (access) {
    if (!(await access(request.headers))) return new Response('Forbidden', { status: 403 });
    if (login) return context.redirect('/', 303);
    if (url.pathname === '/api/logout/' && request.method === 'POST') {
      return context.redirect('/cdn-cgi/access/logout', 303);
    }
  } else if (!login && !(await session?.get('owner'))) {
    return api ? new Response(null, { status: 401 }) : context.redirect('/login/', 303);
  }
  if (writing && url.pathname !== '/api/images/') {
    const length = request.headers.get('content-length');
    if (!length) return new Response(null, { status: 411 });
    const limit = url.pathname === '/api/drafts/' ? 4 : 2;
    if (Number(length) > limit * 1024 * 1024) return new Response(null, { status: 413 });
  }
  const response = await next();
  // Only authenticated preview images can be retained, with mandatory revalidation.
  const preview = url.pathname === '/api/preview-image/' && !writing &&
    (response.status === 200 || response.status === 304) && response.headers.has('ETag');
  response.headers.set('Cache-Control', preview ? 'private, no-cache' : 'no-store');
  response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  response.headers.set('Referrer-Policy', 'same-origin');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (access) response.headers.set('Strict-Transport-Security', 'max-age=604800');
  response.headers.set('Content-Security-Policy', url.pathname === '/preview/'
    ? "frame-ancestors 'self'; base-uri 'none'; default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-src https://www.youtube-nocookie.com; form-action 'none'"
    : "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
  return response;
});
