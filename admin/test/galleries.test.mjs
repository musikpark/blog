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
  const { privateMemberships } = await import('../src/post-categories.mjs');
  const hidden = new Map([['categories', new Map([['same', '일반']])],
    ['mcategories', new Map([['other', '마이너']])]]);
  assert.deepEqual(privateMemberships({ categories: ['other'], mcategories: ['same'] }, hidden), []);
  assert.deepEqual(privateMemberships({ categories: ['same'], mcategories: ['other'] }, hidden), ['일반', '마이너ⓜ']);
  for (const entry of [{ ...first, thumbnail: 'gallery/' + upload }, minor]) {
    const current = async () => (await catalog()).galleries.find(g => g.id === entry.id);
    const edit = async props => run({ ...entry, revision: (await current()).revision, ...props });
    await edit({ private: true });
    assert.equal((await current()).private, true);
    await edit({ title: 'Renamed' });
    assert.equal((await current()).private, true);
    await edit({ private: false });
    assert.equal((await current()).private, false);
    assert.ok(!('private' in parse(await readFile(join(content, entry.kind, entry.id + '.yaml'), 'utf8'))));
    assert.equal(galleryChange.safeParse({ ...entry, private: 'false' }).success, false);
  }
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
  const article = join(content, 'post/valid.mdx');
  const example = '---\ntitle: 검사\ncategories: [2d]\n---\n';
  const secret = join(content, 'post/secret.mdx');
  await writeFile(secret, example.replace('title:', 'private: true\ntitle:') + 'Secret');
  await writeFile(article, example.replace('title:', 'personal:\n  title: Personal\n  body: "[[secret]]"\ntitle:') + '[[secret]]');
  const filtered = (await inspect()).issues.filter(issue => issue.message.includes('secret'));
  assert.equal(filtered.length, 1);
  assert.match(filtered[0].message, /공개용/);
  assert.ok(!filtered[0].url.includes('edition=personal'));
  await rm(secret);
  await writeFile(article, example + [
    '### 첫 제목', '', '## 정상', '', '#### 건너뜀', '',
    '문장\u200B사이\u200B', '둘째\u00A0줄 👩‍💻', '',
    '[[valid]] [[missing|글]] [갤러리](/g/2d/) [마이너](/m/new-one/)', '',
    '[상대](../missing-two/?test#section) [외부](https://example.org/g/bad/)', '',
    '<a href="https://www.musik.gallery/m/absent/">링크</a>', '',
    '[참조][id]', '', '[id]: /posts/missing-three/', '',
    '```md', '###### 무시', '[코드](/g/no/) \u200B', '```', '',
    '`[[no]] \u200B` <code>공백\u200B</code>',
  ].join('\n'));
  const warnings = (await inspect()).issues.filter(issue => issue.label.endsWith('valid.mdx'));
  assert.equal(warnings.length, 8, JSON.stringify(warnings));
  for (const [line, text] of [[1, 'H1 → H3'], [5, 'H2 → H4'], [7, 'U+200B'], [8, 'U+00A0'],
    [10, '/posts/missing/'], [12, '/posts/missing-two/'], [14, '/m/absent/'], [16, '/posts/missing-three/']]) {
    assert.ok(warnings.some(issue => issue.url === '/write/?post=valid&line=' + line && issue.message.includes(text)), text);
  }
  await writeFile(article, example + '<Img src="');
  assert.ok((await inspect()).issues.some(issue => issue.message.includes('본문 검사 생략')));
  await rm(article);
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
