import { z } from 'astro/zod';
import { jsonAction } from '../../lib/json-action';
import { applyChanges, lintChanges } from '../../lib/post-lint.mjs';
import { DraftError, saveDraft } from '../../lib/library.mjs';

const field = z.string().max(512);
const choices = z.array(field).max(200);
const schema = z.strictObject({
  personal: z.strictObject({
    title: field, description: z.string().max(10000), body: z.string().max(500000), image: field,
  }).nullable().optional(),
  editingPersonal: z.boolean().optional(),
  format: z.enum(['save', 'check']).optional(),
  id: z.uuid(), revision: field, original: field, originalHash: field,
  pubDate: field.optional(), updDate: field.optional(),
  slug: field, title: field, description: z.string().max(10000),
  private: z.boolean().optional(), image: field.optional(), memo: z.string().max(10000).optional(),
  categories: choices, mcategories: choices, body: z.string().max(500000),
});

export const POST = jsonAction(schema, '입력 형식이나 글의 길이를 확인하세요.',
  '파일을 저장하지 못했습니다.', async ({ format, ...input }) => {
    if (!format) return saveDraft(input);

    // Incomplete MDX is a normal draft. Never block saving on a syntax error.
    const active = input.editingPersonal ? input.personal : input;
    if (!active) throw new DraftError('편집할 버전을 확인하세요.');
    let edits;
    try {
      edits = lintChanges(active.body, 'draft.mdx');
    } catch (error) {
      if (!(error instanceof DraftError) || error.status !== 422) throw error;
      const saved = format === 'check' ? {} : await saveDraft(input);
      return { ...saved, skipped: true };
    }
    if (!edits.length && format === 'check') return { unchanged: true };
    const body = applyChanges(active.body, edits);
    if (body.length > 500000) {
      const saved = format === 'check' ? {} : await saveDraft(input);
      return { ...saved, skipped: true };
    }
    active.body = body;
    const saved = await saveDraft(input);
    return { ...saved, edits };
  });
