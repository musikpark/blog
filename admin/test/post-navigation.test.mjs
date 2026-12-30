import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, after } from 'node:test';

const root = await mkdtemp(join(tmpdir(), 'musik-navigation-'));
after(() => rm(root, { force: true, recursive: true }));
const content = process.env.MUSIK_CONTENT_DIR = join(root, 'content');
const releases = process.env.MUSIK_RELEASES = join(root, 'live');
process.env.MUSIK_ADMIN_DATA = join(root, 'private');
const { saveDraft, changeTrash, listTrash, draftTitleVersion } = await import('../src/lib/library.mjs');
const { publishedLinks, switchPosts } = await import('../src/lib/post-navigation.mjs');
const { preflight } = await import('../src/lib/preflight.mjs');
for (const folder of ['post','gallery','minor-gallery']) await mkdir(join(content, folder), { recursive: true });
await writeFile(join(content, 'gallery/dev.yaml'), 'title: 개발');
for (const slug of ['one', 'hidden']) await writeFile(join(content, 'post', slug + '.mdx'), '---\ntitle: ' + slug + '\n---\n본문');
async function release(slug) {
  for (const edition of ['private', 'public']) await createPage(edition, slug);
}
async function createPage(edition, slug, markup = '<h2 id="target">Target</h2>') {
  const dir = join(releases, 'html', edition);
  await mkdir(join(dir, 'posts', slug), { recursive: true });
  await writeFile(join(dir, 'index.html'), '');
  await writeFile(join(dir, 'posts', slug, 'index.html'), '<article class="post-content">' + markup + '</article>');
}
await release('one');
const draft = { id: randomUUID(), title: '새 글', slug: 'my-draft', original: '', revision: '',
  originalHash: '', description: '', body: '본문', categories: ['dev'], mcategories: [] };

test('switch cache tracks changed draft titles, slugs, trash and restores, without leaking drafts to links', async () => {
  assert.equal((await switchPosts()).length, 2);
  const save = async () => { draft.revision = (await saveDraft(draft)).revision; };
  await save();
  assert.equal((await switchPosts())[0].title, draft.title);
  const version = draftTitleVersion();
  draft.body += ' 수정';
  await save();
  assert.equal(draftTitleVersion(), version);
  draft.title = '다른 제목';
  await save();
  assert.equal((await switchPosts())[0].title, draft.title);
  draft.slug = 'new-slug';
  await save();
  assert.match((await switchPosts())[0].hint, /new-slug$/);
  assert.deepEqual((await publishedLinks()).list.map(item => item.slug), ['one']);
  await changeTrash({ action: 'trash', id: draft.id, revision: draft.revision });
  assert.equal((await switchPosts()).length, 2);
  await changeTrash({ ...(await listTrash())[0], action: 'restore' });
  assert.equal((await switchPosts())[0].title, draft.title);
});

test('metadata refresh notices external edits while preserving unchanged entries', async t => {
  const now = Date.now();
  const post = join(content, 'post/one.mdx');
  await switchPosts();
  await writeFile(post, '---\ntitle: Changed externally\n---\nnew body');
  t.mock.method(Date, 'now', () => now + 31000);
  const list = await switchPosts();
  assert.equal(list.find(p => p.key === 'post=one').title, 'Changed externally');
  assert.equal(list.find(p => p.key === 'post=hidden').title, 'hidden');
  assert.equal((await publishedLinks()).list[0].title, 'Changed externally');
});

test('preflight shares published anchors and a new release invalidates both caches', async () => {
  const a = await publishedLinks();
  const b = await publishedLinks('public');
  const [x,y] = await Promise.all([a.lookup('one', false), b.lookup('one', false)]);
  assert.equal(x, y);
  assert.equal(x[0].slug, 'target');
  const check = () => preflight({ ...draft, body: '[test](/posts/one/#target)' });
  assert.deepEqual(await check(), []);
  await rename(join(releases, 'html'), join(releases, 'previous'));
  await release('hidden');
  assert.deepEqual((await publishedLinks()).list.map(item => item.slug), ['hidden']);
  assert.match((await switchPosts()).find(p => p.key === 'post=one').hint, /^게시글/);
  assert.ok((await check()).some(issue => issue.message.includes('내부 링크')));
});

test('editions separate titles, visibility, heading caches, backlinks and preflight', async () => {
  await rename(join(releases, 'html'), join(releases, 'second'));
  await writeFile(join(content, 'post/one.mdx'), '---\ntitle: Reader\ncategories: [dev]\npersonal:\n  title: Owner\n  body: Private\n---\nPublic');
  await writeFile(join(content, 'post/hidden.mdx'), '---\ntitle: Hidden\nprivate: true\ncategories: [dev]\n---\nHidden');
  await writeFile(join(content, 'minor-gallery/staff.yaml'), 'title: Staff\nprivate: true');
  await createPage('public', 'one', '<h2 id="reader">Reader</h2>');
  await createPage('private', 'one', '<h2 id="owner">Owner</h2><a href="/posts/hidden/">Hidden</a>');
  await createPage('private', 'hidden', '<a href="/posts/one/">Owner</a>');
  const [personal, visible] = await Promise.all([publishedLinks('private'), publishedLinks('public')]);
  assert.deepEqual(visible.list, [{ slug: 'one', title: 'Reader' }]);
  assert.equal(personal.list.find(p => p.slug === 'one').title, 'Owner');
  assert.deepEqual(await personal.lookup('one', false), [{ title: 'Owner', slug: 'owner' }]);
  assert.deepEqual(await visible.lookup('one', false), [{ title: 'Reader', slug: 'reader' }]);
  assert.deepEqual(await visible.lookup('one', true), []);
  assert.deepEqual(await personal.lookup('one', true), [{ slug: 'hidden', title: 'Hidden' }]);
  assert.deepEqual(await personal.lookup('hidden', true), [{ slug: 'one', title: 'Owner' }]);
  const check = (edition, body) => preflight({ ...draft, edition, body });
  assert.deepEqual(await check('public', '[r](/posts/one/#reader)'), []);
  assert.deepEqual(await check('public', '본문<private>[p](/posts/one/#owner) [[hidden]] [g](/m/staff/)</private>'), []);
  assert.equal((await check('public', '본문<private>[[hidden]]</private> [[hidden]]')).length, 1);
  assert.ok((await check('public', '본문<private>닫기 누락')).some(issue => issue.blocking));
  assert.ok((await check('public', '~~~md\nexample\n<private>메모</private>'))
    .some(issue => issue.blocking && issue.target === 1 && issue.message.includes('코드 블록')));
  assert.ok((await check('public', '<private>전부 비공개</private>')).some(issue => issue.blocking));
  assert.deepEqual(await check('private', '[p](/posts/one/#owner) [[hidden]] [g](/m/staff/)'), []);
  assert.equal((await check('public', '[p](/posts/one/#owner) [[hidden]] [g](/m/staff/)')).length, 3);
  assert.equal((await check('private', '[r](/posts/one/#reader)')).length, 1);
  assert.equal((await check('public', '[p](https://my.musik.gallery/posts/one/)')).length, 1);
  assert.equal((await check('public', '[p](/posts/one/?m=staff)')).length, 1);
});

test('a newly hidden gallery removes recommendations even before the next build', async () => {
  const { galleryChanged } = await import('../src/lib/library.mjs');
  await writeFile(join(content, 'gallery/dev.yaml'), 'title: 개발\nprivate: true');
  galleryChanged();
  assert.deepEqual((await publishedLinks('public')).list, []);
  assert.equal((await publishedLinks('private')).list.length, 2);
});
