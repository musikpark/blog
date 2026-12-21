import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { parse } from 'yaml';

test('gallery editing, reference guards and media inspection', async t => {
  const root = await mkdtemp(join(tmpdir(), 'musik-gallery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const content = join(root, 'src/content');
  process.env.MUSIK_CONTENT_DIR = content;
  process.env.MUSIK_ADMIN_DATA = root;
  delete process.env.MUSIK_RELEASES;
  for (const dir of ['gallery','minor-gallery','gallery-groups','post','../assets/imgs']) {
    await mkdir(join(content, dir), { recursive: true });
  }
  const { catalog, changeGallery, galleryChange } = await import('../src/lib/galleries.mjs');
  const { storeImage } = await import('../src/lib/images.mjs');
  const { inspect, duplicateGroups } = await import('../src/lib/inspect.mjs');
  const run = input => changeGallery(galleryChange.parse(input));
  const groups = join(content, 'gallery-groups/minor-gallery-groups.yaml');
  await writeFile(groups, '# Keep\n- id: first\n  title: First\n  order: 10\n');
  const group = { action: 'save', kind: 'group', id: 'other', title: 'Other', order: 0, create: true,
    revision: (await catalog()).groupRevision };
  await run(group);
  await assert.rejects(run(group), { status: 409 });
  group.revision = (await catalog()).groupRevision;
  await assert.rejects(run(group), { status: 409 });
  await run({ ...group, create: false, order: 5 });
  assert.match(await readFile(groups,'utf8'), /# Keep/);
  const first = { action: 'save', kind: 'gallery', id: '2d', title: '2D', revision: '', description: 'A: #B' };
  await assert.rejects(run(first), /썸네일/);
  assert.ok(!galleryChange.safeParse({ ...first, id: '../escape' }).success);
  assert.ok(!galleryChange.safeParse({ ...first, relatedSites: [{title:'x',url:'javascript:alert(1)'}] }).success);
  await assert.rejects(run({ ...first, thumbnail: '../path.png' }), /썸네일/);
  const bytes = await sharp({ create: { width: 5, height: 4, channels: 3, background: 'red' } }).png().toBuffer();
  const upload = (await storeImage(bytes, '갤러리 + 섬네일.png')).slice(8);
  assert.equal(upload, '갤러리 + 섬네일.png');
  await run({ ...first, upload, relatedSites: [{ title: 'Web', url:'https://example.org' }] });
  const privateFile = join(root, 'uploads', upload);
  await assert.rejects(readFile(privateFile), { code: 'ENOENT' });
  assert.deepEqual(await readFile(join(content, 'gallery', upload)), bytes);
  assert.deepEqual(await duplicateGroups(), []);
  // A fresh upload followed by a failed save must remain available for retry.
  await storeImage(bytes, upload);
  await assert.rejects(run({ ...first, upload }), { status: 409 });
  assert.deepEqual(await readFile(privateFile), bytes);
  const minor = { ...first, kind: 'minor-gallery', id: 'new-one', group: 'other', thumbnail: 'gallery/' + upload };
  await assert.rejects(run({ ...minor, id: '2d' }), /마이너/);
  await assert.rejects(run({ ...minor, group: 'missing' }), /그룹/);
  await run({ ...minor, upload });
  assert.deepEqual(await readFile(join(content, 'minor-gallery', upload)), bytes);
  await assert.rejects(readFile(privateFile), { code: 'ENOENT' });
  await rm(join(content, 'minor-gallery', upload));
  await storeImage(bytes, upload);
  await run({ ...minor, create: false, revision: (await catalog()).galleries.find(g => g.id === 'new-one').revision });
  const path = join(content, 'minor-gallery/new-one.yaml');
  assert.equal(parse(await readFile(path, 'utf8')).thumbnail, '../gallery/' + upload);
  const data = await catalog();
  const delGroup = { ...group, action: 'delete', revision: data.groupRevision };
  await assert.rejects(run(delGroup), /소속/);
  const previous = data.galleries.find(g => g.id === 'new-one');
  await run({ ...minor, title: 'Changed', revision: previous.revision });
  await assert.rejects(run({ ...minor, revision: previous.revision }), { status: 409 });
  const del = { ...minor, action: 'delete', revision: (await catalog()).galleries.find(g => g.id === 'new-one').revision };
  const source = '---\ntitle: Test\nimage: missing cover.avif\ncategories: [2d]\nmcategories: [new-one, missing]\n---\n' +
    '<Img src="imgs/missing.png" />\n[broken](/g/gone/)\n```\n<Img src="imgs/example.png" />\n```';
  for (const dir of [join(content,'post'), join(root,'drafts'), join(root,'trash')]) {
    await mkdir(dir, { recursive: true });
    const doc = join(dir,'_article.mdx');
    await writeFile(doc, source);
    await assert.rejects(run(del), { status: 409 });
    const { imageCount, issues } = await inspect();
    assert.equal(issues.length, 4);
    assert.ok(issues.some(issue => issue.message.includes('assets/missing cover.avif')));
    assert.equal(imageCount, 2);
    const [duplicates] = await duplicateGroups();
    assert.deepEqual(duplicates.map(file => file.scope).sort(), ['gallery', 'uploads']);
    assert.ok(issues.some(issue => issue.message.includes('assets/missing.png')));
    assert.ok(issues.some(issue => issue.message.includes('/g/gone/')));
    await rm(doc);
  }
  await run(del);
  await run(delGroup);
  assert.equal((await catalog()).groups.length, 1);
  assert.deepEqual(await readFile(join(content,'gallery',upload)), bytes);
  // A malformed gallery should not prevent checking image bytes or private uploads.
  await writeFile(groups, 'invalid: [');
  await writeFile(join(content, 'gallery/bad.yaml'), 'invalid: [');
  await assert.rejects(inspect());
  assert.equal((await duplicateGroups())[0].length, 2);
  await writeFile(join(root, 'uploads', upload), await sharp(bytes).resize(7, 8).png().toBuffer());
  assert.equal((await duplicateGroups()).length, 0);
});
