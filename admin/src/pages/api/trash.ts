import { postTrash, isPublishing, slugPattern } from '../../lib/publish.mjs';
import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { changeTrash, emptyTrash, DraftError } from '../../lib/library.mjs';

const revision = z.string().regex(/^[a-f0-9]{64}$/);
const draft = { id: z.uuid(), revision };
const schema = z.union([
  z.strictObject({ action: z.literal('removePost'), slug: z.string().max(200).regex(slugPattern),
    revision, wasLive: z.boolean(), edit: z.strictObject(draft).optional() }),
  z.strictObject({ id: z.string().max(210).regex(/^post\.[a-z0-9]+(?:-[a-z0-9]+)*\.mdx?$/),
    revision, action: z.enum(['restore', 'purge']), deletedAt: z.int().positive() }),
  z.strictObject({ action: z.literal('empty'), revision }),
  z.strictObject({ ...draft, action: z.literal('trash') }),
  z.strictObject({ ...draft, action: z.enum(['restore', 'purge']), deletedAt: z.int().positive() }),
]);

export const POST = jsonAction(schema, '잘못된 휴지통 요청입니다.',
  '휴지통 작업을 완료하지 못했습니다. 목록을 새로고침하세요.',
  input => {
    if (isPublishing()) throw new DraftError('빌드 중입니다. 잠시 후 다시 시도하세요.', 409);
    if (input.action === 'empty') return emptyTrash(input.revision);
    if (input.action === 'removePost' || (input.action === 'restore' && input.id.startsWith('post.'))) {
      return postTrash(input);
    }
    return changeTrash(input);
  });
