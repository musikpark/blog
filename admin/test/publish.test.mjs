import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// The production switch relies on Linux rename semantics for directory symlinks.
if (process.platform === 'win32') {
  test.skip('Linux release switch (run in the Compose tools container)', () => {});
} else {
  await publicationTests();
}

async function publicationTests() {
  const root = await mkdtemp(join(tmpdir(), 'musik-publish-'));
  after(() => rm(root, { recursive: true, force: true }));
  const releases = process.env.MUSIK_RELEASES = join(root, 'releases');
  const content = process.env.MUSIK_CONTENT_DIR = join(root, 'src/content');
  process.env.MUSIK_ADMIN_DATA = join(root, 'data');
  const { publish, liveSlugs } = await import('../src/lib/publish.mjs');
  const { openDraft, openPost, saveDraft } = await import('../src/lib/library.mjs');

  for (const name of ['post', 'gallery', 'minor-gallery']) await mkdir(join(content, name), { recursive: true });
  await writeFile(join(content, 'gallery/dev.yaml'), 'title: 개발');
  for (const name of ['package.json', 'tsconfig.json', 'astro.config.mjs']) await writeFile(join(root, name), '');
  await mkdir(join(root, 'public'));
  await mkdir(join(releases, 'blue/posts/first'), { recursive: true });
  await symlink('blue', join(releases, 'html'), 'dir');
  const original = '---\ntitle: 글\ncategories: [dev]\npubDate: 2026-12-13T12:00:00\nimage: ./a.jpg\n---\n본문';
  const file = join(content, 'post/first.mdx');
  await writeFile(file, original);
  await writeFile(join(content, 'post/hidden.mdx'), original);

  async function draft(fields = {}) {
    const input = {
      id: randomUUID(), revision: '', original: '', originalHash: '', slug: 'second',
      title: '둘째', description: '', categories: ['dev'], mcategories: [], body: '글', ...fields,
    };
    return { ...input, ...await saveDraft(input) };
  }
  async function build(dir) {
    await assert.rejects(readFile(join(dir, 'src/content/post/hidden.mdx')), { code: 'ENOENT' });
    for (const name of ['first', 'second']) {
      await mkdir(join(dir, 'dist/posts', name), { recursive: true });
      await writeFile(join(dir, 'dist/posts', name, 'index.html'), name);
    }
    await writeFile(join(dir, 'dist/index.html'), 'ok');
  }

  test('validation, stale edits, simultaneous publishing and failed builds leave drafts and live files intact', async () => {
    const empty = await draft({ categories: [] });
    await assert.rejects(publish(empty.id, empty.revision, build), /갤러리/);
    const post = await draft();
    await assert.rejects(publish(post.id, 'stale', build), { status: 409 });
    await assert.rejects(publish(post.id, post.revision, async () => {
      await assert.rejects(publish(post.id, post.revision, build), { status: 409 });
      throw new Error('failed build');
    }), /failed build/);
    assert.equal(openDraft(post.id).revision, post.revision);
    await assert.rejects(publish(post.id, post.revision, async dir => {
      await build(dir);
      await saveDraft({ ...post, body: '다른 탭' });
    }), { status: 409 });
    assert.equal(openDraft(post.id).body, '다른 탭');
    assert.equal(await readlink(join(releases, 'html')), 'blue');
    await assert.rejects(openPost('second'), { status: 404 });
    assert.equal(await readFile(file, 'utf8'), original);
  });

  test('publishing switches releases, removes only the published draft and preserves metadata on update', async () => {
    const post = await draft();
    await publish(post.id, post.revision, build);
    assert.throws(() => openDraft(post.id), { status: 404 });
    assert.equal(await readlink(join(releases, 'html')), 'green');
    assert.deepEqual(await liveSlugs(), new Set(['first', 'second']));
    const saved = await openPost('second');
    assert.match(saved.meta.pubDate, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/);
    assert.ok(!('_draft' in saved.meta));
    const edit = await draft({ ...await openPost('first'), title: '수정됨' });
    await publish(edit.id, edit.revision, build);
    const updated = await openPost('first');
    assert.equal(updated.meta.title, '수정됨');
    assert.equal(updated.meta.pubDate, '2026-12-13T12:00:00');
    assert.equal(updated.meta.image, './a.jpg');
    assert.ok(updated.meta.updDate);
    assert.equal(await readlink(join(releases, 'html')), 'blue');
  });

  test('source changed during build is not replaced', async () => {
    const edit = await draft({ ...await openPost('first') });
    await assert.rejects(publish(edit.id, edit.revision, async dir => {
      await build(dir);
      await writeFile(file, original + 'VS Code');
    }), { status: 409 });
    assert.equal(await readFile(file, 'utf8'), original + 'VS Code');
    assert.equal(openDraft(edit.id).revision, edit.revision);
    assert.equal(await readlink(join(releases, 'html')), 'blue');
  });
}
