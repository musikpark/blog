import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { deleteUploads } from '../../lib/cleanup.mjs';
import { ImageError, uploadName } from '../../lib/images.mjs';

const schema = z.strictObject({
  action: z.literal('delete'),
  files: z.array(z.strictObject({
    name: z.string().regex(uploadName), size: z.int().nonnegative(), modified: z.int(),
  })).min(1).max(100),
});

export const POST: APIRoute = async ({ request }) => {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return new Response(null, { status: 415 });
  }
  const result = schema.safeParse(await request.json().catch(() => null));
  if (!result.success) return Response.json({ error: '삭제할 이미지를 확인하세요.' }, { status: 400 });
  try {
    deleteUploads(result.data.files);
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof ImageError) return Response.json({ error: error.message }, { status: error.status });
    console.error(error);
    return Response.json({ error: '정리를 마치지 못했습니다. 다시 검사하세요.' }, { status: 500 });
  }
};
