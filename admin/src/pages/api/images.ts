import type { APIRoute } from 'astro';
import { join } from 'node:path';
import { contentRoot } from '../../../paths.mjs';
import { maxImageBytes } from '../../image-options.mjs';
import { ImageError, isAvifSequence, storeImage, thumbnail } from '../../lib/images.mjs';

function galleryRoot(scope: string | null) {
  return scope === 'gallery' || scope === 'minor-gallery' ? join(contentRoot, scope) : undefined;
}

export const POST: APIRoute = async ({ request, url }) => {
  const length = Number(request.headers.get('content-length'));
  if (!length) return new Response(null, { status: 411 });
  if (length > maxImageBytes) return new Response(null, { status: 413 });
  try {
    let name;
    try { name = decodeURIComponent(request.headers.get('X-Image-Name') ?? ''); }
    catch { throw new ImageError('이미지 파일명을 확인하세요.', 400); }
    const bytes = Buffer.from(await request.arrayBuffer());
    return Response.json({ src: await storeImage(bytes, name, galleryRoot(url.searchParams.get('scope'))) });
  } catch (error) {
    if (error instanceof ImageError) return Response.json({ error: error.message }, { status: error.status });
    console.error(error);
    return Response.json({ error: '이미지를 저장하지 못했습니다.' }, { status: 500 });
  }
};

export const GET: APIRoute = async ({ url }) => {
  const scope = url.searchParams.get('scope');
  const root = galleryRoot(scope);
  const preview = await thumbnail(url.searchParams.get('name') ?? '', !!root || scope === 'assets', root).catch(() => null);
  if (!preview) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(preview), {
    headers: { 'Content-Type': isAvifSequence(preview) ? 'image/avif' : 'image/webp', 'X-Content-Type-Options': 'nosniff' },
  });
};
