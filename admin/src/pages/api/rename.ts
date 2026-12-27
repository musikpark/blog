import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { renameSlug } from '../../lib/publish.mjs';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const schema = z.strictObject({
  kind: z.enum(['post', 'gallery', 'minor-gallery']),
  from: z.string().max(200),
  to: z.string().max(200),
  revision: hash,
  token: hash.optional(),
});

export const POST = jsonAction(schema, '슬러그와 문서 정보를 확인하세요.',
  '슬러그 변경을 완료하지 못했습니다. 서버 로그를 확인하세요.', input => renameSlug(input));
