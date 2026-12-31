import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import sharp from 'sharp';

const root = await mkdtemp(join(tmpdir(), 'musik-assets-'));
after(() => rm(root, { recursive: true, force: true }));
process.env.MUSIK_CONTENT_DIR = join(root, 'src/content');
process.env.MUSIK_ADMIN_DATA = join(root, 'private');
const { scanAssets, unusedOriginals } = await import('../src/lib/asset-scan.mjs');
const { deleteUploads } = await import('../src/lib/cleanup.mjs');
const { thumbnail } = await import('../src/lib/images.mjs');
const { imagesRoot } = await import('../paths.mjs');

for (const dir of ['src/content/post', 'src/components', 'src/pages', 'src/styles', 'src/lib',
  'src/assets/imgs/a', 'src/assets/imgs/b', 'private/drafts', 'private/trash']) {
  await mkdir(join(root, dir), { recursive: true });
}
const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).png().toBuffer();
const hashName = 'e'.repeat(32) + '.png';
const names = ['a/one.png', 'b/one.png', 'a/same.png', 'b/same.png', 'cat.png', 'long cat.png',
  '사진 한 장.png', 'logo.png', 'bg.png', 'cover.png', 'wip.png', 'saved.png', 'draft.png',
  'home.png', '한국어.png', 'pic 1(1).png', hashName];
for (const name of names) await writeFile(join(imagesRoot, name), bytes);

test('indexes source imports, bare names, explicit nested paths, Markdown, drafts and trash', async () => {
  const sources = {
    'src/content/post/_hidden.mdx': 'image: "../../assets/imgs/cover.png"\n<Img src="long cat.png" />\n<ImgCollage images={[{ src: "imgs/a/one.png" }]} />\n![[same.png]]',
    'src/content/post/post.md': '![pic](imgs/pic%201\\(1\\).png)\n![](' + encodeURIComponent('사진 한 장.png') + ')',
    'src/styles/blog.css': 'background: url(../assets/imgs/bg.png)',
    'src/components/A.astro': "import logo from '../assets/imgs/logo.png'",
    'src/pages/index.astro': '<Img src="/src/assets/imgs/home.png" />',
    'src/content/test.yaml': 'image: 한국어.png',
    'private/drafts/test.mdx': '<Img src="draft.png" />\n<Img src="uploads/' + hashName + '" />\n<Img src="wip.png',
    'private/trash/test.mdx': '![image](imgs/saved.png)',
  };
  for (const [name, text] of Object.entries(sources)) await writeFile(join(root, name), text);
  const { total, unused } = await scanAssets();
  assert.equal(total, names.length);
  assert.deepEqual(unused.map(file => file.name).sort(), ['b/one.png', 'cat.png', hashName]);
  assert.throws(() => deleteUploads(unused), { status: 409 });
  assert.deepEqual(await readFile(join(imagesRoot, hashName)), bytes);
});

test('release filtering keeps encoded originals, lightbox links, variants and unknown assets', async () => {
  const output = join(root, 'dist');
  const assets = join(output, '_astro');
  await mkdir(assets, { recursive: true });
  for (const file of ['cat.A-4B_2wC.png', 'cat.A-4B_2wC_small.png', 'other.q1234567.png',
    'bg.12345678.png', 'long cat.QWERTY12.png', 'draft.abcdefgh.png', 'logo.1234.png']) {
    await writeFile(join(assets, file), bytes);
  }
  await writeFile(join(output, 'index.html'), '<img src="/_astro/long%20cat.QWERTY12.png" data-original="/_astro/draft.abcdefgh.png">');
  await writeFile(join(assets, 'main.css'), 'background: url(bg.12345678.png)');
  assert.deepEqual(await unusedOriginals(output, imagesRoot), new Set([join(assets, 'cat.A-4B_2wC.png')]));
});

test('asset thumbnails stay within the image directory and do not serve SVG', async () => {
  assert.ok(await thumbnail('b/one.png', true));
  assert.ok(await thumbnail('사진 한 장.png', true));
  const sequence = Buffer.from('0000002c6674797061766973', 'hex');
  await writeFile(join(imagesRoot, 'sequence.avif'), sequence);
  assert.deepEqual(await thumbnail('sequence.avif', true), sequence);
  for (const name of ['../one.png', 'b/../cat.png', '/cat.png', 'b\\one.png', 'x.svg']) {
    assert.equal(await thumbnail(name, true), null);
  }
  if (process.platform !== 'win32') {
    await symlink(imagesRoot, join(imagesRoot, 'link'), 'dir');
    assert.equal(await thumbnail('link/cat.png', true), null);
    await assert.rejects(scanAssets(), /심볼릭/);
  }
});
