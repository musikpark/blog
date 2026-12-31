import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { manageImage } from '../../lib/publish.mjs';
import { uploadName } from '../../image-options.mjs';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const name = z.string().max(255).regex(uploadName);
const fields = {
  scope: z.enum(['assets', 'uploads']),
  from: name,
  owner: z.union([
    z.strictObject({ post: z.string().min(1).max(200), revision: hash }),
    z.strictObject({ draft: z.uuid(), revision: hash }),
  ]),
  token: hash.optional(),
};
const schema = z.discriminatedUnion('action', [
  z.strictObject({ ...fields, action: z.literal('rename'), to: name }),
  z.strictObject({ ...fields, action: z.literal('delete') }),
  z.strictObject({ action: z.literal('unused'), scope: z.literal('assets'), from: name, token: hash.optional() }),
]);

export const POST = jsonAction(schema, '이미지와 게시글 정보를 확인하세요.',
  '파일을 변경하지 못했습니다. 사용처와 서버 로그를 확인하세요.', data => manageImage(data));
