import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { changeTrash, emptyTrash } from '../../lib/library.mjs';

const revision = z.string().regex(/^[a-f0-9]{64}$/);
const draft = { id: z.uuid(), revision };
const schema = z.union([
  z.strictObject({ action: z.literal('empty'), revision }),
  z.strictObject({ ...draft, action: z.literal('trash') }),
  z.strictObject({ ...draft, action: z.enum(['restore', 'purge']), deletedAt: z.int().positive() }),
]);

export const POST = jsonAction(schema, '잘못된 휴지통 요청입니다.',
  '휴지통 작업을 완료하지 못했습니다. 목록을 새로고침하세요.',
  input => input.action === 'empty' ? emptyTrash(input.revision) : changeTrash(input));
