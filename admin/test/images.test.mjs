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
const { ImageError, compareImages, publishImages, storeImage, thumbnail } = await import('../src/lib/images.mjs');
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

test('compression keeps the stem, EXIF orientation and only the smaller file', async () => {
  const photo = await sample().withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const path = await storeImage(photo, '풍경.jpg', undefined, true);
  assert.equal(path, 'uploads/풍경.avif');
  const avif = await readFile(join(root, path));
  const info = await sharp(avif).metadata();
  assert.equal(info.compression, 'av1');
  assert.deepEqual([info.width, info.height], [150, 300]);
  assert(avif.length < photo.length);
  assert.equal(await storeImage(avif, '풍경.avif', undefined, true), path);
  assert.equal(await storeImage(photo, '풍경.jpg', undefined, true), path);
  const png = await sample().resize(1).png().toBuffer();
  const tiny = await storeImage(png, 'tiny.png', undefined, true);
  assert.equal(tiny, 'uploads/tiny.png');
  assert.deepEqual(await readFile(join(root, tiny)), png);
});

test('animated uploads retain timing and loop count through publication', async () => {
  const page = Buffer.from(Array.from({ length: 256 * 128 }, (_, i) => i % 256));
  const frame = data => sharp(data, { raw: { width: 256, height: 128, channels: 1 } }).png().toBuffer();
  const frames = [await frame(page), await frame(page.reverse())];
  const gif = await sharp(frames, { join: { animated: true } }).gif({ delay: [90, 180], loop: 3 }).toBuffer();
  const path = await storeImage(gif, 'motion.gif', undefined, true);
  assert.equal(path, 'uploads/motion.webp');
  const webp = await readFile(join(root, path));
  assert(webp.length < gif.length);
  const meta = await sharp(webp, { animated: true }).metadata();
  assert.deepEqual([meta.pages, meta.delay, meta.loop], [2, [90, 180], 3]);
  assert.equal(await storeImage(webp, 'motion.webp', undefined, true), path);
  await publishImages(formatImages([{ src: path }], 'single', '', ''));
  assert.deepEqual(await readFile(join(root, 'src/assets/imgs/motion.webp')), webp);
});

test('the compression queue rejects excess work and recovers after bad inputs', async () => {
  const jobs = Array.from({ length: 5 }, () => storeImage(Buffer.from('bad'), '', undefined, true));
  const results = await Promise.allSettled(jobs);
  assert.deepEqual(results.map(r => r.reason.status), [415, 415, 415, 415, 429]);
  const png = await sample().png().toBuffer();
  assert.equal(await storeImage(png, 'ok.png', undefined, true), 'uploads/ok.avif');
});

test('comparison returns exact upload bytes without staging files and bounds quality choices', async () => {
  const png = await sample().png().toBuffer();
  const before = await readdir(join(root, 'uploads'));
  const [fine, normal] = await compareImages(png, ['fine', 'normal']);
  const [compact, custom] = await compareImages(png, ['compact', '76']);
  assert.deepEqual([fine.quality, normal.quality, compact.quality, custom.quality], [82, 65, 45, 76]);
  assert.deepEqual(await readdir(join(root, 'uploads')), before);
  for (const levels of [['0'], ['101'], ['1e2'], ['__proto__'], ['fine', 'fine'], ['fine', 'normal', 'compact']]) {
    await assert.rejects(compareImages(png, levels), { status: 400 });
  }
  const path = await storeImage(png, 'custom.png', undefined, '76');
  assert.equal(path, 'uploads/custom.avif');
  assert.deepEqual(await readFile(join(root, path)), custom.bytes);
  const [skip] = await compareImages(custom.bytes, ['normal']);
  assert.match(skip.reason, /AVIF/);
  const [larger] = await compareImages(await sample().resize(1).png().toBuffer(), ['fine']);
  assert.match(larger.reason, /원본/);
});

test('compression preserves clear, translucent and opaque areas and animated transparency', async () => {
  const width = 256, height = 128;
  function frame(shift, translucent = false) {
    const pixels = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const x = (i + shift) % width;
      pixels[i * 4] = x;
      pixels[i * 4 + 1] = Math.floor(i / width) * 2;
      pixels[i * 4 + 3] = x < 64 ? 0 : translucent && x < 128 ? 128 : 255;
    }
    return sharp(pixels, { raw: { width, height, channels: 4 } }).png().toBuffer();
  }
  const alpha = input => sharp(input, { animated: true }).extractChannel('alpha').raw().toBuffer();
  const png = await frame(0, true);
  const [still] = await compareImages(png, ['normal']);
  assert.equal(still.ext, 'avif');
  const mask = await alpha(still.bytes);
  assert.ok(mask[16] <= 1 && Math.abs(mask[96] - 128) <= 1 && mask[224] >= 254);

  const frames = [await frame(0), await frame(128)];
  const gif = await sharp(frames, { join: { animated: true } }).gif({ delay: [80, 140], loop: 3 }).toBuffer();
  const [motion] = await compareImages(gif, ['normal']);
  assert.equal(motion.ext, 'webp');
  assert.deepEqual(await alpha(motion.bytes), await alpha(gif));
  const path = await storeImage(motion.bytes, 'transparent.gif', undefined, 'fine');
  assert.equal(path, 'uploads/transparent.webp');
  assert.deepEqual(await readFile(join(root, path)), motion.bytes);
  assert.equal(selectedName({ type: 'image/apng', name: 'motion.apng' }).extension, '.png');
});
