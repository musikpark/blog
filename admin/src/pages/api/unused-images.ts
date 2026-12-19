import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { deleteUploads } from '../../lib/cleanup.mjs';
import { uploadName } from '../../lib/images.mjs';

const schema = z.strictObject({
  action: z.literal('delete'),
  files: z.array(z.strictObject({
    name: z.string().regex(uploadName), size: z.int().nonnegative(), modified: z.int(),
  })).min(1).max(100),
});

export const POST = jsonAction(schema, '삭제할 이미지를 확인하세요.',
  '정리를 마치지 못했습니다. 다시 검사하세요.', data => deleteUploads(data.files));
