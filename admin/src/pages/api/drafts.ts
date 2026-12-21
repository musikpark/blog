import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { saveDraft } from '../../lib/library.mjs';

const field = z.string().max(512);
const choices = z.array(field).max(200);
const schema = z.strictObject({
  id: z.uuid(), revision: field, original: field, originalHash: field,
  slug: field, title: field, description: z.string().max(10000),
  image: field.optional(), memo: z.string().max(10000).optional(),
  categories: choices, mcategories: choices, body: z.string().max(500000),
});

export const POST = jsonAction(schema, '입력 형식이나 글의 길이를 확인하세요.',
  '파일을 저장하지 못했습니다.', saveDraft);
