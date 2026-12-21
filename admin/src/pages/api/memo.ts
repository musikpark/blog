import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { DraftError, originals, saveMemo } from '../../lib/library.mjs';
import { isPublishing } from '../../lib/publish.mjs';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const memo = z.string().max(10000);
const schema = z.union([
  z.strictObject({ original: z.string().min(1).max(512), originalHash: hash, previous: z.string(), memo }),
  z.strictObject({ id: z.uuid(), revision: hash, memo }),
]);

export const POST = jsonAction(schema, '글과 메모의 형식을 확인하세요.',
  '메모를 저장하지 못했습니다. 파일과 쓰기 권한을 확인하세요.', async input => {
    if ('original' in input) {
      const path = (await originals()).find(post => post.slug === input.original)?.path;
      if (isPublishing()) throw new DraftError('빌드가 끝난 뒤 메모를 다시 저장하세요.', 409);
      return saveMemo(input, path);
    }
    return saveMemo(input);
  });
