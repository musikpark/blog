import { defineMiddleware } from 'astro:middleware';

// Local phase only. Do not trust a reverse proxy or enable a public origin here.
export const onRequest = defineMiddleware(async (context, next) => {
  const { url, request, session } = context;
  const origin = 'http://127.0.0.1:' + (process.env.PORT || '4380');
  const api = url.pathname.startsWith('/api/') || url.pathname === '/preview/';
  const login = url.pathname === '/login/';
  const writing = !['GET', 'HEAD'].includes(request.method);
  if (url.origin !== origin || request.headers.get('host') !== url.host ||
      (writing && request.headers.get('origin') !== origin)) {
    return new Response('Forbidden', { status: 403 });
  }
  if (!login && !(await session?.get('owner'))) {
    return api ? new Response(null, { status: 401 }) : context.redirect('/login/', 303);
  }
  if (writing && url.pathname !== '/api/images/') {
    const length = request.headers.get('content-length');
    if (!length) return new Response(null, { status: 411 });
    if (Number(length) > 2 * 1024 * 1024) return new Response(null, { status: 413 });
  }
  const response = await next();
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  response.headers.set('Referrer-Policy', 'same-origin');
  response.headers.set('Content-Security-Policy', url.pathname === '/preview/'
    ? "frame-ancestors 'self'; base-uri 'none'; default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-src https://www.youtube-nocookie.com; form-action 'none'"
    : "frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  return response;
});
