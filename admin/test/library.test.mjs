import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = await mkdtemp(join(tmpdir(), 'musik-library-'));
after(() => rm(root, { recursive: true, force: true }));
process.env.MUSIK_ADMIN_DATA = join(root, 'private');
process.env.MUSIK_CONTENT_DIR = root;
const { changeTrash, draftPath, listDocuments, listTrash, openDraft, openPost, saveDraft } = await import('../src/lib/library.mjs');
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
  await assert.rejects(saveDraft({ ...empty(), original: 'first', slug: 'first', originalHash: 'old' }), { status: 409 });
});

test('body autosaves skip collection scans and changed references are still validated', async () => {
  const draft = { ...empty(), slug: 'new-post', categories: ['dev'], mcategories: ['blog'] };
  const saved = await saveDraft(draft);
  const dirs = ['gallery', 'minor-gallery', 'post'];
  for (const dir of dirs) await rename(join(root, dir), join(root, '_' + dir));
  let update;
  try {
    update = await saveDraft({ ...draft, revision: saved.revision, body: '변경' });
  } finally {
    for (const dir of dirs) await rename(join(root, '_' + dir), join(root, dir));
  }
  assert.equal(openDraft(draft.id).body, '변경');
  for (const change of [{ slug: 'first' }, { categories: ['dev', 'missing'] }, { mcategories: ['dev'] }]) {
    await assert.rejects(saveDraft({ ...draft, revision: update.revision, ...change }), { status: 400 });
  }
});

test('trash and restore preserve incomplete drafts and reject stale operations', async () => {
  assert.deepEqual(await listTrash(), []);
  const input = { ...empty(), body: '<Img' };
  const { id } = input;
  const first = await saveDraft(input);
  const { revision } = await saveDraft({ ...input, revision: first.revision, body: '<Img src=' });
  const before = await readFile(draftPath(id));
  assert.throws(() => changeTrash({ action: 'trash', id, revision: first.revision }), { status: 409 });
  const draft = (await listDocuments()).drafts.find(item => item.id === id);
  assert.equal(draft.revision, revision);
  changeTrash({ action: 'trash', id, revision });
  assert.throws(() => openDraft(id), { status: 404 });
  await assert.rejects(saveDraft({ ...input, revision }), { status: 409 });
  assert.ok(!(await listDocuments()).drafts.some(item => item.id === id));
  const [trashed] = await listTrash();
  assert.equal(trashed.id, id);
  assert.throws(() => changeTrash({ ...trashed, action: 'purge', deletedAt: trashed.deletedAt - 1 }), { status: 404 });
  assert.throws(() => changeTrash({ ...trashed, action: 'purge', revision: first.revision }), { status: 409 });
  changeTrash({ ...trashed, action: 'restore' });
  assert.deepEqual(await readFile(draftPath(id)), before);
  assert.deepEqual(await listTrash(), []);
  assert.throws(() => changeTrash({ ...trashed, action: 'purge' }), { status: 404 });
  assert.throws(() => changeTrash({ ...trashed, id: '../first', action: 'trash' }), { status: 400 });
});

test('restore never overwrites an active draft and purge only deletes the trashed copy', async () => {
  const post = await openPost('first');
  const input = { ...empty(), original: 'first', originalHash: post.originalHash, slug: 'first', body: post.body };
  const uploads = join(root, 'private', 'uploads');
  await mkdir(uploads);
  const attachment = join(uploads, 'a.jpg');
  await writeFile(attachment, 'keep');
  const { id } = input;
  const { revision } = await saveDraft(input);
  changeTrash({ action: 'trash', id, revision });
  const [trashed] = await listTrash();
  await saveDraft({ ...input, body: 'new' });
  assert.throws(() => changeTrash({ ...trashed, action: 'restore' }), { status: 409 });
  changeTrash({ ...trashed, action: 'purge' });
  assert.deepEqual(await listTrash(), []);
  assert.equal(openDraft(id).body, 'new');
  assert.equal(await readFile(file, 'utf8'), original);
  assert.equal(await readFile(attachment, 'utf8'), 'keep');
});

test('reject unknown paths, occupied slugs and invalid gallery references', async () => {
  await assert.rejects(openPost('../first'), { status: 404 });
  assert.throws(() => openDraft('../first'), { status: 400 });
  for (const input of [{ id: '../first' }, { slug: 'first' }, { slug: '../x' }, { categories: ['blog'] }, { mcategories: ['dev'] }]) {
    await assert.rejects(saveDraft({ ...empty(), ...input }), { status: 400 });
  }
});
