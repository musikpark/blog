import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = await mkdtemp(join(tmpdir(), 'musik-library-'));
after(() => rm(root, { recursive: true, force: true }));
process.env.MUSIK_ADMIN_DATA = join(root, 'private');
process.env.MUSIK_CONTENT_DIR = root;
const { listDocuments, openDraft, openPost, saveDraft } = await import('../src/lib/library.mjs');
for (const group of ['post', 'gallery', 'minor-gallery']) await mkdir(join(root, group));
await writeFile(join(root, 'gallery', 'dev.yaml'), 'title: 개발');
await writeFile(join(root, 'minor-gallery', 'blog.yaml'), 'title: 블로그');
const file = join(root, 'post', 'first.mdx');
const original = '---\r\ntitle: 글\r\ncategories: [dev]\r\npubDate: 2026-12-18T12:00:00\r\nimage: ./a.jpg\r\n---\r\n\r\n<Img src="a.jpg" />\r\n';
await writeFile(file, original);
const empty = () => ({
  id: randomUUID(), revision: '', original: '', originalHash: '', slug: '',
  title: '', description: '', body: '', categories: [], mcategories: [],
});

test('incomplete drafts and literal MDX round-trip without execution', async () => {
  const draft = { ...empty(), body: '\n---\n{throwError()}\n</textarea>\n한글\n' };
  await saveDraft(draft);
  assert.equal(openDraft(draft.id).body, draft.body);
  assert.ok((await listDocuments()).drafts.some(item => item.id === draft.id));
});

test('editing a copy preserves metadata, body and original bytes', async () => {
  const post = await openPost('first');
  const draft = {
    ...empty(), original: 'first', originalHash: post.originalHash, slug: 'first',
    body: post.body, title: '제목: "테스트"', categories: ['dev'], mcategories: ['blog'],
  };
  const { revision } = await saveDraft(draft);
  await saveDraft({ ...draft, revision, description: '설명' });
  const saved = openDraft(draft.id);
  assert.equal(saved.meta.title, draft.title);
  assert.equal(saved.meta.pubDate, '2026-12-18T12:00:00');
  assert.equal(saved.meta.image, './a.jpg');
  assert.equal(saved.body, '\n<Img src="a.jpg" />\n');
  assert.equal(await readFile(file, 'utf8'), original);
});

test('reject duplicate saves, concurrent modifications and stale originals', async () => {
  const draft = empty();
  const { revision } = await saveDraft(draft);
  await assert.rejects(saveDraft(draft), { status: 409 });
  const results = await Promise.allSettled(['one', 'two'].map(body => saveDraft({ ...draft, revision, body })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.status, 409);
  await assert.rejects(saveDraft({ ...empty(), original: 'first', originalHash: 'old' }), { status: 409 });
});

test('reject unknown paths, occupied slugs and invalid gallery references', async () => {
  await assert.rejects(openPost('../first'), { status: 404 });
  assert.throws(() => openDraft('../first'), { status: 400 });
  for (const input of [{ id: '../first' }, { slug: 'first' }, { slug: '../x' }, { categories: ['blog'] }, { mcategories: ['dev'] }]) {
    await assert.rejects(saveDraft({ ...empty(), ...input }), { status: 400 });
  }
});
