import type { APIRoute } from 'astro';
import type { z } from 'astro/zod';
import { DraftError } from './library.mjs';
import { ImageError } from './images.mjs';

export function jsonAction<T>(schema: z.ZodType<T>, invalid: string, failure: string,
  action: (data: T) => unknown): APIRoute {
  return async ({ request }) => {
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return new Response(null, { status: 415 });
    }
    const input = schema.safeParse(await request.json().catch(() => null));
    if (!input.success) return Response.json({ error: invalid }, { status: 400 });
    try {
      const result = await action(input.data);
      return result === undefined ? new Response(null, { status: 204 }) : Response.json(result);
    } catch (error) {
      if (error instanceof DraftError || error instanceof ImageError) {
        return Response.json({ error: error.message }, { status: error.status });
      }
      console.error(error);
      return Response.json({ error: failure }, { status: 500 });
    }
  };
}
