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
const { changeTrash, emptyTrash, trashRevision, draftPath, listDocuments, listTrash, openDraft, openPost, saveDraft, saveMemo } = await import('../src/lib/library.mjs');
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

test('memo-only saves preserve the exact MDX, timestamps and revision of the article', async () => {
  const path = join(root, 'post', 'memo.mdx');
  const before = '\uFEFF' + original.replace('title: 글', 'title: 글 # keep\r\nupdDate: 2026-12-21T12:34:56');
  await writeFile(path, before);
  const { originalHash } = await openPost('memo');
  const memo = '스크린샷: 교체 #1\n참고 자료 추가\n---\n</textarea>';
  const input = { original: 'memo', originalHash, previous: '', memo };
  const edit = { ...empty(), slug: 'memo', original: 'memo', originalHash, title: '초안', body: '편집 중' };
  const draft = await saveDraft(edit);
  const count = (await listDocuments()).drafts.length;
  saveMemo(input, path);
  const post = await openPost('memo');
  assert.equal(post.meta.memo, memo);
  assert.equal(post.originalHash, originalHash);
  assert.equal(post.meta.updDate, '2026-12-21T12:34:56');
  assert.equal((await listDocuments()).drafts.length, count);
  assert.equal((await listDocuments()).drafts.find(row => row.id === edit.id).meta.memo, memo);
  assert.equal(openDraft(edit.id).revision, draft.revision);
  assert.throws(() => saveMemo(input, path), { status: 409 });
  saveMemo({ ...input, previous: memo, memo: '다음' }, path);
  saveMemo({ ...input, previous: '다음', memo: '  ' }, path);
  assert.equal(await readFile(path, 'utf8'), before);
  await writeFile(path, before + 'edit');
  assert.throws(() => saveMemo(input, path), { status: 409 });
  await rm(path);
});

test('only a new draft owns its memo and a memo edit preserves savedAt', async () => {
  const input = { ...empty(), title: '새 글', memo: '첫 메모', body: '내용' };
  const { revision, savedAt } = await saveDraft(input);
  const request = { id: input.id, revision, memo: '메모 수정' };
  const result = saveMemo(request);
  assert.throws(() => saveMemo(request), { status: 409 });
  const saved = openDraft(input.id);
  assert.equal(saved.meta.memo, request.memo);
  assert.equal(saved.savedAt, savedAt);
  assert.equal(saved.revision, result.revision);
  assert.equal(saved.body, input.body);
  saveMemo({ ...request, revision: saved.revision, memo: '' });
  assert.ok(!Object.hasOwn(openDraft(input.id).meta, 'memo'));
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

test('empty trash verifies the full list and leaves active drafts, uploads and unrelated files alone', async () => {
  const add = async () => {
    const input = empty();
    const { revision } = await saveDraft(input);
    changeTrash({ action: 'trash', id: input.id, revision });
    return input.id;
  };
  const id = await add();
  const first = await listTrash();
  await add();
  await assert.rejects(emptyTrash(trashRevision(first)), { status: 409 });
  const both = await listTrash();
  assert.equal(both.length, 2);
  const revision = trashRevision(both);
  assert.equal(trashRevision([...both].reverse()), revision);
  const row = both.find(entry => entry.id === id);
  changeTrash({ ...row, action: 'restore' });
  await assert.rejects(emptyTrash(revision), { status: 409 });
  assert.equal((await listTrash()).length, 1);
  await add();
  const list = await listTrash();
  const trash = join(root, 'private', 'trash');
  const note = join(trash, 'keep.txt');
  const upload = join(root, 'private', 'uploads', 'keep.png');
  await mkdir(join(root, 'private', 'uploads'), { recursive: true });
  await writeFile(note, 'keep');
  await writeFile(upload, 'image');
  await writeFile(join(trash, list[0].id + '.' + list[0].deletedAt + '.mdx'), '\\nchanged', { flag: 'a' });
  await assert.rejects(emptyTrash(trashRevision(list)), { status: 409 });
  const current = await listTrash();
  assert.equal(current.length, 2);
  await emptyTrash(trashRevision(current));
  assert.deepEqual(await listTrash(), []);
  assert.equal(openDraft(id).revision, row.revision);
  assert.equal(await readFile(note, 'utf8'), 'keep');
  assert.equal(await readFile(upload, 'utf8'), 'image');
  assert.equal(await readFile(file, 'utf8'), original);
  await assert.rejects(emptyTrash(trashRevision(current)), { status: 409 });
});
