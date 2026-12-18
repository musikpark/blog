import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { DraftError } from '../../lib/library.mjs';
import { ImageError } from '../../lib/images.mjs';
import { publish, setPublished } from '../../lib/publish.mjs';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const schema = z.union([
  z.strictObject({ id: z.uuid(), revision: hash, wasLive: z.boolean() }),
  z.strictObject({ slug: z.string().max(200), originalHash: hash, visible: z.boolean() }),
]);

export const POST: APIRoute = async ({ request }) => {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return new Response(null, { status: 415 });
  }
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: '편집기를 다시 열어 발행 상태를 확인하세요.' }, { status: 400 });
  try {
    const data = input.data;
    return Response.json('visible' in data
      ? await setPublished(data.slug, data.originalHash, data.visible)
      : await publish(data.id, data.revision, undefined, data.wasLive));
  } catch (error) {
    if (error instanceof DraftError || error instanceof ImageError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    console.error(error);
    return Response.json({ error: '발행 상태를 변경하지 못했습니다. 서버 로그를 확인하세요.' }, { status: 500 });
  }
};
