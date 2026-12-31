import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import sharp from 'sharp';
import { formats, imageAlt, maxImageBytes, selectedName, validBase } from '../src/image-options.mjs';
import { citationLink, formatCitation, formatImages, formatVideo, mediaAt, videoInput } from '../src/media.mjs';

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

test('staging copies only actual image sources, keeps private files and rejects conflicts', async () => {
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
  assert.equal((await publishImages(body)).body, expected);
  assert.equal((await publishImages(body)).body, expected);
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

test('editor filenames keep their extension and automatic alt follows the saved name', async () => {
  const chosen = selectedName({ name: '여행.서울.JPEG', type: 'image/jpeg' });
  assert.deepEqual(chosen, { base: '여행.서울', extension: '.JPEG' });
  assert.deepEqual(selectedName({ name: 'image', type: 'image/png' }), { base: 'image', extension: '.png' });
  assert.deepEqual(selectedName({ name: '봄#눈.avif', type: '' }), { base: '봄_눈', extension: '.avif' });
  assert.equal(validBase('일본 여행.2'), true);
  for (const name of ['', '.hidden', '../path', 'bad#name', '한'.repeat(71)]) assert.equal(validBase(name), false);
  const long = selectedName({ name: '한'.repeat(69) + '😀.png', type: 'image/png' });
  assert.equal(long.base, '한'.repeat(69));
  const name = '바다.여름' + chosen.extension;
  const first = await storeImage(await sample().jpeg().toBuffer(), name);
  const second = await storeImage(await sample().resize(22).jpeg().toBuffer(), name);
  assert.equal(imageAlt(first), '바다.여름');
  assert.equal(imageAlt(second), '바다.여름-2');
  for (const layout of ['single', '2', 'carousel']) {
    const images = [first, second].map(src => ({ src, alt: imageAlt(src) }));
    const mdx = formatImages(images, layout, '', '');
    const block = mediaAt(mdx, mdx.indexOf(second));
    assert.deepEqual(block.images ?? [block.props], layout === 'single' ? images.slice(1) : images);
  }
});

test('preserves filenames and bytes, resolving collisions in private and published files', async () => {
  const png = await sample().png().toBuffer();
  const other = await sample().resize(30).png().toBuffer();
  const name = '도쿄 東京 + 산책 (1).PNG';
  const first = 'uploads/' + name;
  const second = first.replace('.PNG', '-2.PNG');
  assert.equal(await storeImage(png, name), first);
  assert.deepEqual(await Promise.all([storeImage(other, name), storeImage(other, name)]), [second, second]);
  assert.equal(await storeImage(png, '별도 이름.png'), 'uploads/별도 이름.png');
  const body = formatImages([{ src: first }, { src: second }], '2', '', '');
  assert.equal((await publishImages(body)).body, body.replaceAll('uploads/', 'imgs/'));
  assert.deepEqual(await readFile(join(root, 'src/assets/imgs', name)), png);
  assert.deepEqual(await readFile(join(root, second)), other);
  await rm(join(root, first));
  assert.equal(await storeImage(other, name), second);
  assert.equal(await storeImage(png, name), first);
  const gallery = join(root, 'src/content/gallery');
  await mkdir(gallery, { recursive: true });
  await writeFile(join(gallery, 'cover.png'), other);
  assert.equal(await storeImage(png, 'cover.png', gallery), 'uploads/cover-2.png');
  assert.equal(await storeImage(png, 'cover.png'), 'uploads/cover.png');
  assert.equal(await storeImage(png, '../cover.exe'), 'uploads/_cover.png');
  assert.equal(await storeImage(await sample().jpeg().toBuffer(), '원본.JPEG'), 'uploads/원본.JPEG');
});

test('concurrent different uploads never replace each other', async () => {
  const inputs = await Promise.all([8, 9, 10].map(width => sample().resize(width).png().toBuffer()));
  const paths = await Promise.all(inputs.map(bytes => storeImage(bytes, '동시.png')));
  assert.deepEqual(new Set(paths), new Set(['uploads/동시.png', 'uploads/동시-2.png', 'uploads/동시-3.png']));
  for (const [index, path] of paths.entries()) assert.deepEqual(await readFile(join(root, path)), inputs[index]);
});

test('citations accept plain titles, URLs and Markdown links without double wrapping', () => {
  const url = 'https://example.org/news_(2026)?v=a&t=35#part';
  const markdown = '[도시의 기억](' + url + ')';
  const values = ['김하늘', '“도시의 기억”', '문화연구', '', '', '2026', ''];
  assert.deepEqual(citationLink(' ' + url + ' '), { title: '', url });
  assert.deepEqual(citationLink(markdown), { title: '도시의 기억', url });
  assert.equal(citationLink('기존 출처 ' + markdown), undefined);
  assert.equal(formatCitation(values), '김하늘 〈도시의 기억〉 **문화연구** (2026).');
  const linked = formatCitation(values, url);
  assert.equal(linked, '김하늘 〈[도시의 기억](https://example.org/news_%282026%29?v=a&t=35#part)〉 **문화연구** (2026).');
  values[1] = markdown;
  assert.equal(formatCitation(values, url), linked);
  assert.equal(formatCitation(values), '김하늘 〈' + markdown + '〉 **문화연구** (2026).');
  for (const address of ['javascript:alert(1)', 'broken', 'https://', 'https://test.com/a b']) {
    assert.throws(() => formatCitation(values, address), /제목 링크/);
  }
  values[1] = '';
  assert.throws(() => formatCitation(values, url), /표시할 제목/);
  for (const layout of ['single', '2', 'carousel']) {
    const images = [{ src: 'imgs/test.jpg' }, { src: 'imgs/second.jpg' }];
    const block = formatImages(images, layout, '설명', linked, {});
    assert.equal(mediaAt(block, 3).props.source, linked);
  }
});
