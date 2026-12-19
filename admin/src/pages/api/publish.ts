import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { publish, setPublished } from '../../lib/publish.mjs';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const schema = z.union([
  z.strictObject({ id: z.uuid(), revision: hash, wasLive: z.boolean() }),
  z.strictObject({ slug: z.string().max(200), originalHash: hash, visible: z.boolean() }),
]);

export const POST = jsonAction(schema, '편집기를 다시 열어 발행 상태를 확인하세요.',
  '발행 상태를 변경하지 못했습니다. 서버 로그를 확인하세요.', data => 'visible' in data
    ? setPublished(data.slug, data.originalHash, data.visible)
    : publish(data.id, data.revision, undefined, data.wasLive));
