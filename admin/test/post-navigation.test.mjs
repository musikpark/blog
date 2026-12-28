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
const { saveDraft, changeTrash, listTrash, draftTitleVersion, originals } = await import('../src/lib/library.mjs');
const { publishedLinks, preflightLinks, switchPosts } = await import('../src/lib/post-navigation.mjs');
const { preflight } = await import('../src/lib/preflight.mjs');
for (const folder of ['post','gallery','minor-gallery']) await mkdir(join(content, folder), { recursive: true });
await writeFile(join(content, 'gallery/dev.yaml'), 'title: 개발');
for (const slug of ['one', 'hidden']) await writeFile(join(content, 'post', slug + '.mdx'), '---\ntitle: ' + slug + '\n---\n본문');
async function release(slug) {
  const dir = join(releases, 'html');
  await mkdir(join(dir, 'posts', slug), { recursive: true });
  await writeFile(join(dir, 'index.html'), '');
  await writeFile(join(dir, 'posts', slug, 'index.html'), '<article class="post-content"><h2 id="target">Target</h2></article>');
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
  const b = await preflightLinks(await originals());
  const [x,y] = await Promise.all([a.lookup('one', false), b.lookup('one', false)]);
  assert.equal(x, y);
  assert.equal(x[0].slug, 'target');
  const check = () => preflight({ ...draft, body: '[test](/posts/one/#target)' });
  assert.deepEqual(await check(), []);
  await rename(join(releases, 'html'), join(releases, 'previous'));
  await release('hidden');
  assert.deepEqual((await publishedLinks()).list.map(item => item.slug), ['hidden']);
  assert.match((await switchPosts()).find(p => p.key === 'post=one').hint, /^미발행/);
  assert.ok((await check()).some(issue => issue.message.includes('내부 링크')));
});
