import type { APIRoute } from 'astro';
import { listDocuments } from '../../lib/library.mjs';
import { liveSlugs } from '../../lib/publish.mjs';

export const GET: APIRoute = async () => {
  const [{ drafts, posts }, live] = await Promise.all([listDocuments(), liveSlugs()]);
  return Response.json([
    ...drafts.map(({ id, meta, slug }) => ({
      key: 'draft=' + id, title: meta.title || '제목 없음', hint: '초안 · ' + (slug || '슬러그 없음'),
    })),
    ...posts.map(({ meta, slug }) => ({
      key: 'post=' + encodeURIComponent(slug), title: meta.title || slug,
      hint: (live && !live.has(slug) ? '미발행' : '발행됨') + ' · ' + slug,
    })),
  ]);
};
