import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, symlink, writeFile, readFile, readlink, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = await mkdtemp(join(tmpdir(), 'musik-rename-'));
after(() => rm(root, { recursive: true, force: true }));
const releases = process.env.MUSIK_RELEASES = join(root, 'releases');
const content = process.env.MUSIK_CONTENT_DIR = join(root, 'src/content');
const data = process.env.MUSIK_ADMIN_DATA = join(root, 'data');
const { renameSlug, liveSlugs, postTrash } = await import('../src/lib/publish.mjs');
const { activateRename } = await import('../src/lib/slug-rename.mjs');
const { renameLinks } = await import('../src/lib/slug-links.mjs');
const { openDraft, openPost, saveDraft, splitDocument, changeTrash, listTrash } = await import('../src/lib/library.mjs');
const hash = s => createHash('sha256').update(s).digest('hex');
const input = { kind: 'post', from: 'old', to: 'new' };

test('change only wiki targets and local link destinations, preserving examples and anchors', () => {
  const text = [
    '[[old#part|old]] [[ old ]] [old](/posts/old/?g=old#part) [[older]]',
    '[url](https://example.org/posts/old/) [local](https://musik.gallery/posts/old "old")',
    '<a href="/posts/old/">old</a> [other](/posts/old-link/) https://musik.gallery/posts/old/',
    '`[[old]]` <code>[[old]]</code>',
    '```md\n[[old]]\n```',
    '[ref]: /posts/old/#part',
    '| Title |\n| --- |\n| [[old\\|old]] |',
  ].join('\n\n');
  const next = renameLinks(text, 'test.mdx', input);
  assert.equal(next.body, text.replace('[[old#', '[[new#').replace('[[ old ]]', '[[ new ]]')
    .replace('/posts/old/?', '/posts/new/?').replaceAll('musik.gallery/posts/old', 'musik.gallery/posts/new')
    .replace('href="/posts/old/', 'href="/posts/new/').replace('[ref]: /posts/old/', '[ref]: /posts/new/')
    .replace('[[old\\|', '[[new\\|'));
  assert.equal(next.links, 8);
  assert.equal(renameLinks('\uFEFF[x](../old/#note) [y](../../posts/old/)', 'test.md', input).body,
    '\uFEFF[x](../new/#note) [y](../../posts/new/)');
  const md = '<a href="/g/old/2/">old</a> [x](/posts/a/?m=old&g=old#here) [x](https://other.test/?g=old)';
  assert.equal(renameLinks(md, 'test.md', { ...input, kind: 'gallery' }).body,
    md.replace('/g/old/', '/g/new/').replace('&g=old', '&g=new'));
});

test('ignore HTML comments and code examples but update real anchors and literal MDX attributes', () => {
  const examples = [
    '<code>[[old]]</code> <kbd>[x](/posts/old/)</kbd>',
    '<pre>\n<a href="/posts/old/">sample</a>\n</pre>',
    '<!-- <a href="/posts/old/">comment</a> -->',
  ].join('\n\n');
  const html = '<div><code><a href="/posts/old/">sample</a></code><a href="/posts/old/">link</a></div>';
  const md = examples + '\n\n' + html + '\n\n<a href="/posts/old/#note">old</a>';
  assert.deepEqual(renameLinks(md, 'post.md', input), {
    body: md.replace('/old/">link', '/new/">link').replace('/old/#note', '/new/#note'), links: 2,
  });
  const mdx = '예시 <a href={"/posts/old/"}>old</a> <a href={path}>dynamic</a>';
  assert.deepEqual(renameLinks(mdx, 'post.mdx', input), { body: mdx.replace('/old/', '/new/'), links: 1 });
});

test('post and gallery changes are staged, checked and switched together', { skip: process.platform === 'win32' }, async () => {
  for (const name of ['post', 'gallery', 'minor-gallery']) await mkdir(join(content, name), { recursive: true });
  for (const name of ['package.json', 'tsconfig.json', 'astro.config.mjs', 'astro.private.config.mjs']) await writeFile(join(root, name), '');
  await mkdir(join(root, 'public'));
  await mkdir(join(releases, 'blue/private/posts/old'), { recursive: true });
  await writeFile(join(releases, 'blue/private/index.html'), 'home');
  await symlink('blue', join(releases, 'html'), 'dir');
  const yaml = 'title: Old\nrelatedSites:\n  - title: Site\n    url: https://musik.gallery/posts/old/';
  const source = "---\r\ntitle: Post\r\ncategories: ['old'] # hi\r\nmcategories: [old]\r\nmemo: old\r\npubDate: 2026-12-13T12:00:00\r\n---\r\n[[old]] [x](/g/old/) [y](/posts/old/?m=old)";
  const post = join(content, 'post/old.mdx');
  const hidden = join(content, 'post/hidden.md');
  await writeFile(post, source);
  await writeFile(hidden, source);
  for (const kind of ['gallery','minor-gallery']) await writeFile(join(content, kind, 'old.yml'), yaml);
  const args = { ...input, revision: (await openPost('old')).originalHash };
  const id = randomUUID();
  const draft = { id, original: 'old', slug: 'old', originalHash: args.revision, title: 'draft', description: '',
    personal: { title: 'Personal', description: '', body: 'Private\n\n[[old]]\n\nend', image: 'cover.png' },
    body: '[[old]]', categories: ['old'], mcategories: ['old'], revision: '' };
  const saved = await saveDraft(draft);
  const trash = join(data, 'trash', id + '.mdx');
  await mkdir(join(data, 'trash'));
  await writeFile(trash, (await readFile(join(data, 'drafts', id + '.mdx'), 'utf8')).replace(args.revision, 'stale'));
  async function build(dir) {
    const page = async (path, hidden = false) => {
      for (const edition of ['public', 'private']) {
        if (hidden && edition === 'public') continue;
        await mkdir(join(dir, 'dist', edition, path), { recursive: true });
        await writeFile(join(dir, 'dist', edition, path, 'index.html'), path ? 'ok' : '<meta name="musik-edition" content="' + edition + '">');
      }
    };
    await page('');
    for (const [folder, route] of [['post', 'posts'], ['gallery', 'g'], ['minor-gallery', 'm']]) {
      const base = join(dir, 'src/content', folder);
      for (const file of await readdir(base)) {
        await page(route + '/' + file.split('.')[0], /^private: true$/m.test(await readFile(join(base, file), 'utf8')));
      }
    }
  }
  const review = async a => ({ ...a, token: (await renameSlug(a)).token });
  await assert.rejects(renameSlug({ ...args, to: 'hidden' }), { status: 409 });
  await assert.rejects(renameSlug({ ...args, to: '../bad' }), { status: 400 });
  await assert.rejects(renameSlug({ ...args, kind: 'minor-gallery', to: 'new-2' }), { status: 400 });
  const preview = await renameSlug(args);
  assert.deepEqual(preview.counts, { posts: 2, drafts: 1, trash: 1, galleries: 2, links: 10 });
  const apply = { ...args, token: preview.token };
  await assert.rejects(renameSlug(apply, async () => { throw new Error('stop'); }), /stop/);
  await assert.rejects(renameSlug(apply, async dir => {
    await build(dir);
    await saveDraft({ ...draft, revision: saved.revision, body: 'Edited [[old]]' });
  }), { status: 409 });
  await assert.rejects(renameSlug(apply, build), { status: 409 });
  assert.equal(await readlink(join(releases, 'html')), 'blue');
  assert.equal(await readFile(post, 'utf8'), source);
  const changes = [{ path: post, dest: post + '.moved', source, next: 'test' },
    { path: hidden, dest: hidden, source, next: 'test' }];
  assert.throws(() => activateRename({ changes }, () => { throw new Error('switch'); }), /switch/);
  assert.deepEqual((await readdir(join(content, 'post'))).sort(), ['hidden.md', 'old.mdx']);
  for (const file of [post, hidden]) assert.equal(await readFile(file, 'utf8'), source);
  await renameSlug(await review(args), build);
  assert.deepEqual(await liveSlugs(), new Set(['new']));
  assert.equal(openDraft(id).original, 'new');
  assert.equal(openDraft(id).slug, 'new');
  assert.equal(openDraft(id).body.trim(), 'Edited [[new]]');
  assert.equal(openDraft(id).meta.personal.body, 'Private\n\n[[new]]\n\nend');
  assert.equal(openDraft(id).meta.personal.image, 'cover.png');
  assert.equal(openDraft(id).originalHash, (await openPost('new')).originalHash);
  const retired = splitDocument(await readFile(trash, 'utf8')).meta._draft;
  assert.equal(retired.originalHash, 'stale');
  assert.equal(retired.original, 'new');
  for (const kind of ['gallery', 'minor-gallery']) {
    const revision = hash(yaml.replace('/posts/old/', '/posts/new/'));
    const to = kind === 'gallery' ? 'new-2' : 'minor';
    await renameSlug(await review({ ...input, kind, revision, to }), build);
    assert.deepEqual(await readdir(join(content, kind)), [to + '.yml']);
  }
  assert.equal(await readFile(join(content, 'post/new.mdx'), 'utf8'), source.replace("'old'", "'new-2'")
    .replace('[old]', '[minor]').replace('[[old]]', '[[new]]').replace('/g/old/', '/g/new-2/').replace('/posts/old/?m=old', '/posts/new/?m=minor'));
  assert.deepEqual(openDraft(id).meta.categories, ['new-2']);
  assert.deepEqual(openDraft(id).meta.mcategories, ['minor']);
  assert.equal(openDraft(id).originalHash, (await openPost('new')).originalHash);
  const restoredPost = { ...input, from: 'hidden', to: 'still-hidden', revision: (await openPost('hidden')).originalHash };
  const hiddenEdit = { ...draft, id: randomUUID(), original: 'hidden', slug: 'hidden',
    originalHash: restoredPost.revision, title: 'edit', categories: ['new-2'], mcategories: ['minor'] };
  const hiddenSaved = await saveDraft(hiddenEdit);
  await postTrash({ action: 'removePost', slug: 'hidden', wasLive: false,
    revision: hash(await readFile(hidden)), edit: { id: hiddenEdit.id, revision: hiddenSaved.revision } });
  const category = { kind: 'gallery', from: 'new-2', to: 'latest',
    revision: hash(await readFile(join(content, 'gallery/new-2.yml'))) };
  await renameSlug(await review(category), build);
  // A new article can reuse the archived address. Renaming it must not
  // redirect the old edit to the new article and strand it in the trash.
  await writeFile(hidden, "---\ntitle: Replacement\ncategories: [latest]\n---\nreplacement");
  const replacement = { ...input, from: 'hidden', to: 'replacement', revision: (await openPost('hidden')).originalHash };
  await renameSlug(await review(replacement), build);
  const removed = await listTrash();
  assert.equal(removed.find(d => d.id === hiddenEdit.id).meta._draft.original, 'hidden');
  await postTrash({ ...removed.find(d => d.post), action: 'restore' }, build);
  await changeTrash({ ...(await listTrash()).find(d => d.id === hiddenEdit.id), action: 'restore' });
  assert.deepEqual(openDraft(hiddenEdit.id).meta.categories, ['latest']);
  restoredPost.revision = (await openPost('hidden')).originalHash;
  assert.equal(openDraft(hiddenEdit.id).originalHash, restoredPost.revision);
  await renameSlug(await review(restoredPost), build);
  assert.deepEqual(await liveSlugs(), new Set(['new', 'still-hidden']));
  assert.deepEqual(await liveSlugs('public'), new Set(['new']));
  assert.equal((await openPost('still-hidden')).originalHash, restoredPost.revision);
});
