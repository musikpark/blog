import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { changeTrash, DraftError } from '../../lib/library.mjs';

const draft = { id: z.uuid(), revision: z.string().regex(/^[a-f0-9]{64}$/) };
const schema = z.union([
  z.strictObject({ ...draft, action: z.literal('trash') }),
  z.strictObject({ ...draft, action: z.enum(['restore', 'purge']), deletedAt: z.int().positive() }),
]);

export const POST: APIRoute = async ({ request }) => {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return new Response(null, { status: 415 });
  }
  const result = schema.safeParse(await request.json().catch(() => null));
  if (!result.success) return Response.json({ error: '잘못된 휴지통 요청입니다.' }, { status: 400 });
  try {
    changeTrash(result.data);
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof DraftError) return Response.json({ error: error.message }, { status: error.status });
    console.error(error);
    return Response.json({ error: '휴지통 작업을 완료하지 못했습니다.' }, { status: 500 });
  }
};
