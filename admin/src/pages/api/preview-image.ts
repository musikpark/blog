import type { APIRoute } from 'astro';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileVersion } from '../../lib/image-cache.mjs';
import { extname } from 'node:path';
import { imageFile } from '../../lib/preview.mjs';

export const GET: APIRoute = async ({ url, request }) => {
  const image = await imageFile(url.searchParams.get('src') ?? '');
  if (!image) return new Response(null, { status: 404 });
  const { file, stat } = image;
  // Hash only filesystem metadata. A cache hit needs no image read or decode.
  const version = createHash('sha256').update(fileVersion(file, stat)).digest('base64url');
  const tag = '"' + version + '"';
  const headers = {
    ETag: 'W/' + tag,
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  const known = request.headers.get('If-None-Match');
  if (known === '*' || known?.split(',').some(value => value.trim().replace(/^W\//, '') === tag)) {
    return new Response(null, { status: 304, headers });
  }
  const bytes = await readFile(file).catch(() => null);
  if (!bytes) return new Response(null, { status: 404 });
  const ext = extname(file).slice(1).toLowerCase();
  return new Response(bytes, {
    headers: {
      'Content-Type': 'image/' + (ext === 'jpg' ? 'jpeg' : ext),
      ...headers,
    },
  });
};
