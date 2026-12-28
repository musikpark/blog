import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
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
  const { postTrash, publish, liveSlugs, rebuildSite, setPublished } = await import('../src/lib/publish.mjs');
  const { storeImage } = await import('../src/lib/images.mjs');
  const { archivePost, checkRemoval, changeTrash, draftPath, emptyTrash, listDocuments, listTrash,
    openDraft, openPost, saveDraft, saveMemo, trashRevision } = await import('../src/lib/library.mjs');

  for (const name of ['post', 'gallery', 'minor-gallery']) await mkdir(join(content, name), { recursive: true });
  await writeFile(join(content, 'gallery/dev.yaml'), 'title: 개발');
  for (const name of ['package.json', 'tsconfig.json', 'astro.config.mjs']) await writeFile(join(root, name), '');
  await mkdir(join(root, 'public'));
  await mkdir(join(releases, 'blue/posts/first'), { recursive: true });
  await writeFile(join(releases, 'blue/index.html'), 'home');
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
  async function build(dir, names = ['first', 'second']) {
    await assert.rejects(readFile(join(dir, 'src/content/post/hidden.mdx')), { code: 'ENOENT' });
    await mkdir(join(dir, 'dist'), { recursive: true });
    for (const name of names) {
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
    await assert.rejects(readFile(join(root, 'build/src/content/post/second.mdx')), { code: 'ENOENT' });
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

  test('a cover can be set, cleared, validated and saved without a body reference', async () => {
    const input = await draft({ image: 'imgs/photo name.avif' });
    assert.equal(openDraft(input.id).meta.image, 'photo name.avif');
    await assert.rejects(publish(input.id, input.revision, build), /섬네일/);
    await assert.rejects(saveDraft({ ...input, image: '../outside.png' }), /섬네일/);
    await saveDraft({ ...input, image: '' });
    assert.ok(!Object.hasOwn(openDraft(input.id).meta, 'image'));
  });

  test('a changed upload cannot replace the version used by the build', async () => {
    const bytes = await sharp({ create: { width: 8, height: 6, channels: 3, background: 'red' } }).png().toBuffer();
    const image = await storeImage(bytes, '표지 1.png');
    const post = await draft({ image });
    await assert.rejects(publish(post.id, post.revision, async dir => {
      await build(dir);
      await writeFile(join(root, 'data', image), await sharp(bytes).resize(4).png().toBuffer());
    }), { status: 409 });
    await assert.rejects(readFile(join(root, 'src/assets/imgs', image.slice(8))), { code: 'ENOENT' });
    assert.equal(openDraft(post.id).meta.image, image);
  });

  test('publishing switches releases, removes only the published draft and preserves metadata on update', async () => {
    const bytes = await sharp({ create: { width: 8, height: 6, channels: 3, background: 'red' } }).png().toBuffer();
    const image = await storeImage(bytes);
    const post = await draft({ memo: '새 글 메모', image, body: '  글   내용   ' });
    await assert.rejects(publish(post.id, post.revision, async () => { throw new Error('build failed'); }), /build failed/);
    assert.deepEqual(await readFile(join(root, 'data', image)), bytes);
    assert.equal(openDraft(post.id).meta.image, image);
    const name = image.slice(8);
    assert.equal(openDraft(post.id).body, '  글   내용   ');
    await publish(post.id, post.revision, async dir => {
      assert.deepEqual(await readFile(join(dir, 'src/assets/imgs', name)), bytes);
      await build(dir);
    });
    assert.deepEqual(await readFile(join(root, 'src/assets/imgs', name)), bytes);
    await assert.rejects(readFile(join(root, 'data', image)), { code: 'ENOENT' });
    await assert.rejects(readFile(join(root, 'build/dist/index.html')), { code: 'ENOENT' });
    assert.throws(() => openDraft(post.id), { status: 404 });
    assert.equal(await readlink(join(releases, 'html')), 'green');
    assert.deepEqual(await liveSlugs(), new Set(['first', 'second']));
    const saved = await openPost('second');
    assert.match(saved.meta.pubDate, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/);
    assert.ok(!('_draft' in saved.meta));
    assert.equal(saved.meta.memo, '새 글 메모');
    assert.equal(saved.meta.image, name);
    assert.equal(saved.body, '글 내용');
    assert.deepEqual(Object.keys(saved.meta), ['title', 'categories', 'mcategories', 'description', 'image', 'pubDate', 'memo']);
    const edit = await draft({ ...await openPost('first'), title: '수정됨' });
    saveMemo({ original: 'first', originalHash: edit.originalHash, memo: '최신 메모', previous: '' }, file);
    await publish(edit.id, edit.revision, build);
    const updated = await openPost('first');
    assert.equal(updated.meta.title, '수정됨');
    assert.equal(updated.meta.memo, '최신 메모');
    assert.equal(updated.meta.pubDate, '2026-12-13T12:00:00');
    assert.equal(updated.meta.image, './a.jpg');
    assert.ok(updated.meta.updDate);
    assert.deepEqual(Object.keys(updated.meta), ['title', 'categories', 'mcategories', 'description', 'image', 'pubDate', 'updDate', 'memo']);
    assert.equal(await readlink(join(releases, 'html')), 'blue');
  });

  test('keeping the update date preserves a missing or existing value for this edit only', async () => {
    const initial = await openPost('second');
    assert.ok(!Object.hasOwn(initial.meta, 'updDate'));
    const correct = async post => {
      const edit = await draft({ ...post, body: post.body + '\n교정' });
      await publish(edit.id, edit.revision, build, { wasLive: true, keepUpdatedDate: true });
      const saved = await openPost('second');
      assert.equal(saved.meta.pubDate, initial.meta.pubDate);
      assert.equal(saved.body, edit.body);
      assert.ok(!Object.hasOwn(saved.meta, 'keepUpdatedDate'));
      return saved;
    };
    const first = await correct(initial);
    assert.ok(!Object.hasOwn(first.meta, 'updDate'));
    const normal = await draft({ ...first, body: first.body + '\n추가' });
    await publish(normal.id, normal.revision, build);
    const path = join(content, 'post/second.mdx');
    const updated = await openPost('second');
    assert.ok(updated.meta.updDate);
    // Use an older timestamp so a second update within the same second would be detected.
    const date = '2025-01-02T03:04:05';
    await writeFile(path, (await readFile(path, 'utf8')).replace('updDate: ' + updated.meta.updDate, 'updDate: ' + date));
    const last = await correct(await openPost('second'));
    assert.equal(last.meta.updDate, date);
  });

  test('release only removes committed uploads that are unchanged and no longer shared', async () => {
    const bytes = await sharp({ create: { width: 12, height: 9, channels: 3, background: 'navy' } }).png().toBuffer();
    const names = ['본문 + 1.png', '초안 공유.png', '휴지통.png', '다시 첨부.png', '미발행.png', '무관.png'];
    const paths = await Promise.all(names.map(name => storeImage(bytes, name)));
    const body = paths.slice(0, 5).map(src => '<Img src="' + src + '" />').join('\n\n');
    const post = await draft({ ...await openPost('second'), body, image: paths[0] });
    await mkdir(join(root, 'data/trash'), { recursive: true });
    await writeFile(join(root, 'data/trash/old.mdx'), '<Img src="' + paths[2] + '" />');
    await writeFile(join(content, 'post/hidden.mdx'), original + '\n<Img src="' + paths[4] + '" />');
    await publish(post.id, post.revision, async dir => {
      await build(dir);
      await draft({ slug: 'other', image: paths[1] });
      await storeImage(bytes, names[3]);
    });
    await assert.rejects(readFile(join(root, 'data', paths[0])), { code: 'ENOENT' });
    for (const path of paths.slice(1)) assert.deepEqual(await readFile(join(root, 'data', path)), bytes);
    for (const name of names.slice(0, 5)) assert.deepEqual(await readFile(join(root, 'src/assets/imgs', name)), bytes);
    assert.equal((await openPost('second')).body, body.replaceAll('uploads/', 'imgs/'));
    await writeFile(join(content, 'post/hidden.mdx'), original);
  });

  test('withdrawal and republication keep originals, drafts and dates, including the last post', async t => {
    const first = await openPost('first');
    const { originalHash: secondHash } = await openPost('second');
    const edit = await draft({ ...first, title: '수정 초안' });
    t.after(() => rm(draftPath(edit.id)));
    const hide = buildFn => setPublished('first', first.originalHash, false, buildFn);
    await assert.rejects(setPublished('first', 'stale', false, build), { status: 409 });
    await assert.rejects(hide(build), { status: 422 });
    await assert.rejects(hide(async () => { throw new Error('failed build'); }), /failed build/);
    assert.equal((await liveSlugs()).size, 2);
    await hide(async dir => {
      await assert.rejects(readFile(join(dir, 'src/content/post/first.mdx')), { code: 'ENOENT' });
      await assert.rejects(publish(edit.id, edit.revision, build), { status: 409 });
      await build(dir, ['second']);
    });
    assert.deepEqual(await liveSlugs(), new Set(['second']));
    await assert.rejects(hide(build), { status: 409 });
    await assert.rejects(publish(edit.id, edit.revision, build, { wasLive: true }), { status: 409 });
    await setPublished('second', secondHash, false, dir => build(dir, []));
    assert.equal((await liveSlugs()).size, 0);
    assert.deepEqual(await rebuildSite(dir => build(dir, [])), { postCount: 0 });
    assert.equal((await liveSlugs()).size, 0);
    await setPublished('first', first.originalHash, true, dir => build(dir, ['first']));
    await setPublished('second', secondHash, true, build);
    assert.deepEqual(await openPost('first'), first);
    assert.equal(openDraft(edit.id).revision, edit.revision);
    assert.equal((await liveSlugs()).size, 2);
  });

  test('a change to a different live post cancels the release and keeps the draft', async t => {
    const edit = await draft({ ...await openPost('first') });
    t.after(() => rm(draftPath(edit.id)));
    const other = join(content, 'post/second.mdx');
    const saved = await readFile(other);
    const active = await readlink(join(releases, 'html'));
    try {
      await assert.rejects(publish(edit.id, edit.revision, async dir => {
        await build(dir);
        await writeFile(other, 'changed');
      }), /다른 게시글/);
      assert.equal(await readlink(join(releases, 'html')), active);
      assert.equal(openDraft(edit.id).revision, edit.revision);
    } finally {
      await writeFile(other, saved);
    }
  });

  test('source changed during build is not replaced', async t => {
    const before = await readlink(join(releases, 'html'));
    const edit = await draft({ ...await openPost('first') });
    t.after(() => rm(draftPath(edit.id)));
    await assert.rejects(publish(edit.id, edit.revision, async dir => {
      await build(dir);
      await writeFile(file, original + 'VS Code');
    }), { status: 409 });
    assert.equal(await readFile(file, 'utf8'), original + 'VS Code');
    assert.equal(openDraft(edit.id).revision, edit.revision);
    assert.equal(await readlink(join(releases, 'html')), before);
  });

  test('rebuild deploys only live originals, keeps drafts and excludes concurrent publishing', async () => {
    const first = await openPost('first');
    const edit = await draft({ ...first, body: '비공개 초안' });
    const before = await readlink(join(releases, 'html'));
    await writeFile(join(root, 'public/site.txt'), 'updated');
    const result = await rebuildSite(async dir => {
      await assert.rejects(rebuildSite(build), { status: 409 });
      await assert.rejects(publish(edit.id, edit.revision, build), { status: 409 });
      assert.equal(await readFile(join(dir, 'src/content/post/first.mdx'), 'utf8'), await readFile(file, 'utf8'));
      await build(dir);
      await writeFile(join(dir, 'dist/site.txt'), await readFile(join(dir, 'public/site.txt')));
    });
    assert.deepEqual(result, { postCount: 2 });
    assert.notEqual(await readlink(join(releases, 'html')), before);
    assert.equal(await readFile(join(releases, 'html/site.txt'), 'utf8'), 'updated');
    assert.deepEqual(await openPost('first'), first);
    assert.equal(openDraft(edit.id).revision, edit.revision);
    assert.deepEqual(await liveSlugs(), new Set(['first', 'second']));
  });

  test('a failed or incomplete rebuild leaves the active release in place', async () => {
    const before = await readlink(join(releases, 'html'));
    await assert.rejects(rebuildSite(async () => { throw new Error('broken'); }), /broken/);
    await assert.rejects(rebuildSite(dir => build(dir, ['first'])), { status: 422 });
    await assert.rejects(rebuildSite(dir => build(dir, ['first', 'second', 'hidden'])), { status: 422 });
    const source = await readFile(file);
    try {
      await rm(file);
      await assert.rejects(rebuildSite(build), /원본이 없습니다/);
    } finally {
      await writeFile(file, source);
    }
    assert.equal(await readlink(join(releases, 'html')), before);
    assert.equal(await readFile(join(releases, 'html/site.txt'), 'utf8'), 'updated');
  });

  test('unpublished Markdown skips builds, preserves bytes and rejects competing restores', async () => {
    const slug = 'archive-test'.padEnd(200, 'a');
    const path = join(content, 'post', slug + '.md');
    const bytes = '\uFEFF' + original.replaceAll('\n', '\r\n') + '\r\n';
    await writeFile(path, bytes);
    const { revision } = (await listDocuments()).posts.find(row => row.slug === slug);
    const request = { action: 'removePost', slug, revision, wasLive: false };
    const neverBuild = () => assert.fail('Unpublished post should not rebuild');
    await assert.rejects(postTrash({ ...request, wasLive: true }, neverBuild), { status: 409 });
    await assert.rejects(postTrash({ ...request, revision: 'stale' }, neverBuild), { status: 409 });
    await postTrash(request, neverBuild);
    assert(!((await listDocuments()).posts.some(row => row.slug === slug)));
    const [row] = await listTrash();
    assert.equal(row.slug, slug);
    assert.equal(row.revision, revision);
    const restore = { ...row, action: 'restore' };
    await writeFile(path + 'x', original);
    await assert.rejects(postTrash(restore), { status: 409 });
    assert.equal(await readFile(path + 'x', 'utf8'), original);
    await rm(path + 'x');
    await postTrash(restore);
    assert.equal(await readFile(path, 'utf8'), bytes);
    assert.deepEqual(await listTrash(), []);
    await postTrash(request, neverBuild);
    const rows = await listTrash();
    await emptyTrash(trashRevision(rows));
    assert.deepEqual(await listTrash(), []);
  });

  test('published deletion preserves post and edit on failure, restores unpublished without overwrites', async () => {
    const slug = 'first';
    const bytes = await readFile(file, 'utf8');
    const { posts, drafts } = await listDocuments();
    const { revision } = posts.find(row => row.slug === slug);
    const edit = drafts.find(row => row.meta._draft.original === slug);
    const input = { action: 'removePost', slug, revision, wasLive: true };
    const before = await readlink(join(releases, 'html'));
    await assert.rejects(postTrash(input, build), { status: 409 });
    input.edit = { id: edit.id, revision: edit.revision };
    const version = await checkRemoval(input, file);
    // Direct filesystem edits bypass the admin's in-memory version counter.
    const pending = draftPath(edit.id);
    const saved = await readFile(pending, 'utf8');
    await writeFile(pending, saved + 'external');
    assert.throws(() => archivePost(input, file, version, () => assert.fail('unexpected activation')), { status: 409 });
    assert.equal(await readFile(pending, 'utf8'), saved + 'external');
    await writeFile(pending, saved);
    assert.throws(() => archivePost(input, file, version, () => { throw new Error('switch failed'); }), /switch failed/);
    await assert.rejects(postTrash(input, async () => { throw new Error('broken build'); }), /broken build/);
    await assert.rejects(postTrash(input, build), { status: 422 });
    assert.equal(await readlink(join(releases, 'html')), before);
    assert.equal(await readFile(file, 'utf8'), bytes);
    assert.equal(openDraft(edit.id).revision, edit.revision);
    assert.deepEqual(await listTrash(), []);
    await assert.rejects(postTrash(input, async dir => {
      const changed = await saveDraft({ ...openDraft(edit.id).meta, ...openDraft(edit.id), body: 'changed' });
      assert.notEqual(changed.revision, input.edit.revision);
      await build(dir, ['second']);
    }), { status: 409 });
    assert.equal(await readlink(join(releases, 'html')), before);
    assert.deepEqual(await listTrash(), []);
    input.edit.revision = openDraft(edit.id).revision;
    await postTrash(input, async dir => {
      await assert.rejects(readFile(join(dir, 'src/content/post/first.mdx')), { code: 'ENOENT' });
      await build(dir, ['second']);
    });
    assert.deepEqual(await liveSlugs(), new Set(['second']));
    await assert.rejects(openPost(slug), { status: 404 });
    assert.throws(() => openDraft(edit.id), { status: 404 });
    const rows = await listTrash();
    assert.equal(rows.length, 2);
    const archived = rows.find(row => row.post);
    const restore = { ...rows.find(row => row.id === edit.id), action: 'restore' };
    await assert.rejects(changeTrash(restore), { status: 409 });
    await postTrash({ ...archived, action: 'restore' });
    assert.equal(await readFile(file, 'utf8'), bytes);
    assert.deepEqual(await liveSlugs(), new Set(['second']));
    await changeTrash(restore);
    assert.equal(openDraft(edit.id).body, 'changed');
    assert.deepEqual(await listTrash(), []);
  });
}
