import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { DraftError } from '../../lib/library.mjs';
import { ImageError } from '../../lib/images.mjs';
import { publish } from '../../lib/publish.mjs';

const schema = z.strictObject({ id: z.uuid(), revision: z.string().regex(/^[a-f0-9]{64}$/) });

export const POST: APIRoute = async ({ request }) => {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return new Response(null, { status: 415 });
  }
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: '초안을 저장한 뒤 다시 시도하세요.' }, { status: 400 });
  try {
    return Response.json(await publish(input.data.id, input.data.revision));
  } catch (error) {
    if (error instanceof DraftError || error instanceof ImageError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error(error);
    return Response.json({ error: '발행에 실패했습니다. 서버 로그를 확인하세요.' }, { status: 500 });
  }
};
