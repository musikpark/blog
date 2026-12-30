import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { publish, rebuildSite, saveUnpublished, setPublished } from '../../lib/publish.mjs';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const schema = z.union([
  z.strictObject({ action: z.literal('rebuild') }),
  z.strictObject({ action: z.literal('unpublished'), id: z.uuid(), revision: hash }),
  z.strictObject({ id: z.uuid(), revision: hash, wasLive: z.boolean(), expectedPrivate: z.boolean(), keepUpdatedDate: z.boolean().optional() }),
  z.strictObject({ slug: z.string().max(200), originalHash: hash, visible: z.boolean(), expectedPrivate: z.boolean() }),
]);

export const POST = jsonAction(schema, '페이지를 다시 열어 발행 상태를 확인하세요.',
  '배포를 완료하지 못했습니다. 서버 로그를 확인하세요.', data => {
    if ('action' in data) return data.action === 'rebuild' ? rebuildSite() : saveUnpublished(data.id, data.revision);
    if ('visible' in data) return setPublished(data.slug, data.originalHash, data.visible, undefined, data.expectedPrivate);
    const { id, revision, ...options } = data;
    return publish(id, revision, undefined, options);
  });
