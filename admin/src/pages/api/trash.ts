import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { changeTrash } from '../../lib/library.mjs';

const draft = { id: z.uuid(), revision: z.string().regex(/^[a-f0-9]{64}$/) };
const schema = z.union([
  z.strictObject({ ...draft, action: z.literal('trash') }),
  z.strictObject({ ...draft, action: z.enum(['restore', 'purge']), deletedAt: z.int().positive() }),
]);

export const POST = jsonAction(schema, '잘못된 휴지통 요청입니다.',
  '휴지통 작업을 완료하지 못했습니다.', changeTrash);
