import type { APIRoute } from 'astro';
import { join } from 'node:path';
import { contentRoot } from '../../../paths.mjs';
import { maxImageBytes } from '../../image-options.mjs';
import { compareImages, ImageError, isAvifSequence, storeImage, thumbnail } from '../../lib/images.mjs';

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
    const compare = url.searchParams.get('compare');
    if (compare !== null) {
      const levels = compare.split(',');
      const results = await compareImages(bytes, levels);
      const body = new FormData();
      for (const [i, item] of results.entries()) {
        if ('reason' in item) body.set(levels[i], item.reason);
        else body.set(levels[i], new Blob([new Uint8Array(item.bytes)], { type: 'image/' + item.ext }), item.quality + '.' + item.ext);
      }
      return new Response(body);
    }
    const level = url.searchParams.get('quality') || url.searchParams.get('compress') === '1';
    const destination = galleryRoot(url.searchParams.get('scope'));
    return Response.json({ src: await storeImage(bytes, name, destination, level) });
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
