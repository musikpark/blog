import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { DraftError, saveDraft } from '../../lib/library.mjs';

const field = z.string().max(512);
const choices = z.array(field).max(200);
const schema = z.strictObject({
  id: z.uuid(), revision: field, original: field, originalHash: field,
  slug: field, title: field, description: z.string().max(10000),
  categories: choices, mcategories: choices, body: z.string().max(500000),
});

export const POST: APIRoute = async ({ request }) => {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return new Response(null, { status: 415 });
  }
  const result = schema.safeParse(await request.json().catch(() => null));
  if (!result.success) return Response.json({ error: '입력 형식이나 글의 길이를 확인하세요.' }, { status: 400 });
  try {
    return Response.json(await saveDraft(result.data));
  } catch (error) {
    if (error instanceof DraftError) return Response.json({ error: error.message }, { status: error.status });
    console.error(error);
    return Response.json({ error: '파일을 저장하지 못했습니다.' }, { status: 500 });
  }
};
