import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { preflight } from '../../lib/preflight.mjs';

const field = z.string().max(512);
const choices = z.array(field).max(200);
const schema = z.strictObject({
  edition: z.enum(['public', 'private']).default('public'),
  title: field, slug: field, original: field.optional(), image: field.optional(),
  categories: choices, mcategories: choices, body: z.string().max(500000),
});
export const POST = jsonAction(schema, '입력 형식이나 글의 길이를 확인하세요.',
  '발행 전 검사를 완료하지 못했습니다.', preflight);
