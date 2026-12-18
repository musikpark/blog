import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import sharp from 'sharp';
import { formats, maxImageBytes } from '../src/image-options.mjs';
import { formatCitation, formatImages, formatVideo, mediaAt, videoInput } from '../src/media.mjs';

const root = await mkdtemp(join(tmpdir(), 'musik-images-'));
after(() => rm(root, { recursive: true, force: true }));
process.env.MUSIK_ADMIN_DATA = root;
process.env.MUSIK_CONTENT_DIR = join(root, 'src', 'content');
const { ImageError, publishImages, storeImage, thumbnail } = await import('../src/lib/images.mjs');
const sample = () => sharp({ create: { width: 300, height: 150, channels: 3, background: 'navy' } });

test('accepted images retain original bytes and concurrent uploads share one file', async () => {
  for (const [format, ext] of Object.entries(formats)) {
    const bytes = await sample().toFormat(format).toBuffer();
    const [first, second] = await Promise.all([storeImage(bytes), storeImage(bytes)]);
    assert.equal(first, second);
    assert.ok(first.endsWith('.' + ext));
    assert.deepEqual(await readFile(join(root, first)), bytes);
    const preview = await thumbnail(first.split('/')[1]);
    const meta = await sharp(preview).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, 200);
  }
  assert.equal((await readdir(join(root, 'uploads'))).length, Object.keys(formats).length);
});

test('rejects oversized, truncated and non-raster content and ignores arbitrary paths', async () => {
  await assert.rejects(storeImage(Buffer.alloc(maxImageBytes + 1)), { status: 413 });
  await assert.rejects(storeImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), ImageError);
  const png = await sample().png().toBuffer();
  await assert.rejects(storeImage(png.subarray(0, 60)), ImageError);
  assert.equal(await thumbnail('../access-key'), null);
});

test('image blocks quote literal MDX values and preserve order', () => {
  const items = [{ src: 'a.png', alt: 'a "quote" {x}' }, { src: 'b.png' }];
  const single = formatImages(items, 'single', '', '');
  assert.ok(single.includes('  alt={' + JSON.stringify(items[0].alt) + '}'));
  assert.ok(single.includes('/>\n\n<Img\n  src="b.png"'));
  const group = formatImages(items, '3', '사진 모음', '[출처](https://example.org)');
  assert.ok(group.startsWith('<ImgCollage\n  columns={3}\n  caption="사진 모음"'));
  assert.ok(group.indexOf('a.png') < group.indexOf('b.png'));
  assert.ok(formatImages(items, 'carousel', '', '').includes('mode="carousel"'));
});

test('publication copies only actual image sources, keeps private files and rejects conflicts', async () => {
  const bytes = await sample().png().toBuffer();
  const src = await storeImage(bytes);
  const dest = src.replace('uploads/', 'imgs/');
  const target = join(root, 'src', 'assets', dest);
  const single = formatImages([{ src }], 'single', src, '');
  const collage = formatImages([{ src }, { src: 'imgs/old.jpg' }], '2', '', '');
  const example = '~~~mdx\n' + single + '\n~~~\n';
  const body = example + single + '\n\n' + collage;
  const expected = example + single.replace(src, dest) + '\n\n' + collage.replace(src, dest);
  await assert.rejects(readFile(target), { code: 'ENOENT' });
  assert.equal(await publishImages(body), expected);
  assert.equal(await publishImages(body), expected);
  assert.deepEqual(await readFile(target), bytes);
  assert.deepEqual(await readFile(join(root, src)), bytes);
  assert.equal((await readdir(join(root, 'src/assets/imgs'))).length, 1);
  await writeFile(target, 'different');
  await assert.rejects(publishImages(body), { status: 409 });
  assert.equal(await readFile(target, 'utf8'), 'different');
  await assert.rejects(publishImages(single.replace(src, 'uploads/' + '0'.repeat(32) + '.png')), { status: 404 });
});

test('literal media blocks round trip and code examples or expressions stay untouched', () => {
  const images = [{ src: 'imgs/a.png', alt: 'A "B" {C}', spoiler: true }, { src: 'imgs/b.jpg', download: false }];
  const block = formatImages(images, 'carousel', '제목', '출처', { border: 'frame' });
  const parsed = mediaAt(block, block.indexOf('imgs/b'));
  assert.deepEqual(parsed.images, images);
  assert.equal(parsed.props.border, 'frame');
  assert.equal(mediaAt('~~~\n' + block + '\n~~~', 19), undefined);
  assert.equal(mediaAt('<Img src={run()} />', 4), undefined);
  assert.equal(mediaAt('<Img src="test" unknown="lost" />', 4), undefined);
});

test('video time conversion, validation and citation match the editor conventions', () => {
  const props = videoInput('https://youtu.be/F1j1Zx0mXME?t=1m25s&end=100&si=random');
  assert.deepEqual(props, { id: 'F1j1Zx0mXME', start: 85, end: 100 });
  assert.deepEqual(mediaAt(formatVideo(props), 3).props, props);
  assert.throws(() => formatVideo({ ...props, end: 85 }));
  assert.equal(videoInput('https://example.com/watch?v=F1j1Zx0mXME'), undefined);
  assert.equal(formatCitation(['이름', '"제목"', '잡지', '', 'pp. 1 – 4', '(2026)', '참고']),
    '이름 〈제목〉 **잡지** pp. 1-4 (2026). 참고.');
});
