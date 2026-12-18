import type { APIRoute } from 'astro';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { imageFile } from '../../lib/preview.mjs';

export const GET: APIRoute = async ({ url }) => {
  const file = await imageFile(url.searchParams.get('src') ?? '');
  if (!file) return new Response(null, { status: 404 });
  const bytes = await readFile(file).catch(() => null);
  if (!bytes) return new Response(null, { status: 404 });
  const ext = extname(file).slice(1).toLowerCase();
  return new Response(bytes, {
    headers: {
      'Content-Type': 'image/' + (ext === 'jpg' ? 'jpeg' : ext),
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
};
