import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { previewCode } from '../../lib/preview.mjs';

export const POST = jsonAction(z.strictObject({ source: z.string().min(1).max(50000) }),
  '코드 블록을 확인하세요.', '코드를 표시할 수 없습니다.',
  async ({ source }) => ({ html: await previewCode(source) }));
