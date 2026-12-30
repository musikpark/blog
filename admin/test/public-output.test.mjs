import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterArticle, publicLinkPolicy } from '../../src/lib/public-links.mjs';
import { cleanPublicOutput } from '../../src/lib/public-output.mjs';
import { createQuoteData } from '../../src/lib/quotes.mjs';

const visible = publicLinkPolicy({
  posts: [{ id: 'ok' }], galleriesById: new Set(['open']), minorsById: new Set(['minor']),
});

test('public links respect each gallery namespace and the selected gallery context', () => {
  for (const link of ['/posts/ok/?m=minor#target', '/g/open/2/', '/m/minor/', '#here',
    'https://example.com/posts/hidden/', '/g/', '/m/']) assert.ok(visible(link), link);
  for (const link of ['/posts/%68idden', '/posts/ok/?m=open', '/posts/ok/?g=open&g=hidden',
    '/m/open/', '/g/minor/', '//www.musik.gallery/g/hidden/', 'https://my.musik.gallery/',
    'https://admin.musik.gallery/write/', '../hidden/#x']) {
    assert.equal(visible(link, new URL('https://musik.gallery/posts/ok/')), false, link);
  }
});

test('strip private link metadata, heading aliases and hidden downloads only on the public site', () => {
  const raw = '<a href="#secret">secret</a><h2 id="secret">Heading <a title="secret" href="/posts/hidden/">secret</a></h2>' +
    '<a href="/g/hidden/"><button data-original="secret.jpg"></button></a>' +
    '<button data-original="ok.jpg"></button><a href="/posts/ok/">ok</a><code>&lt;a&gt;</code>';
  const headings = [{ slug: 'secret', text: 'secret', depth: 2 }];
  const result = filterArticle(raw, headings, visible, 'ok');
  assert.doesNotMatch(result.html, /hidden|secret/);
  assert.match(result.html, /href="#section-1"/);
  assert.match(result.html, /id="section-1"/);
  assert.ok(result.html.endsWith('<a href="/posts/ok/">ok</a><code>&lt;a&gt;</code>'));
  assert.deepEqual(result.headings, [{ slug: 'section-1', text: '비공개', depth: 2 }]);
  assert.deepEqual([...result.originals], ['ok.jpg']);
  assert.equal(filterArticle(raw, headings, undefined, 'ok').html, raw);
  const source = '- original: test\n  source: { title: secret, url: https://musik.gallery/posts/hidden/ }';
  const pub = createQuoteData(source, { isPublicLink: visible });
  assert.doesNotMatch(pub.json, /secret|hidden/);
  assert.notEqual(pub.version, createQuoteData(source).version);
});

test('public output retains referenced originals, srcsets, templates and CSS by exact path', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'musik-public-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, '_astro'));
  const save = (file, content) => writeFile(join(dir, file), content);
  const keep = ['one.jpg', 'b 찜.png', 'b2.webp', 'poster.jpg', 'thumb.webp', 'y.svg', 'a,b.jpg', 'small.jpg'];
  const drop = ['a.jpg', 'a_2x.webp', 'other.png'];
  for (const name of [...keep, ...drop]) await save('_astro/' + name, name);
  await save('index.html', '<button data-original="/_astro/one.jpg"></button>' +
    '<img srcset="/_astro/b%20찜.png 1x, /_astro/b2.webp 2x">' +
    '<template><img data-preview-srcset="/_astro/thumb.webp 2x"></template>' +
    '<img srcset="/_astro/a,b.jpg, /_astro/small.jpg 2x"><video poster="/_astro/poster.jpg"></video>' +
    '<img src="https://example.com/_astro/other.png"><code>/_astro/a.jpg</code>');
  await save('_astro/styles.css', 'div{background:url(./y.svg)}');
  assert.equal(await cleanPublicOutput(dir), drop.length);
  for (const file of keep) assert.equal(await readFile(join(dir, '_astro', file), 'utf8'), file);
  for (const file of drop) await assert.rejects(readFile(join(dir, '_astro', file)), { code: 'ENOENT' });
  await save('index.html', '<template><a href="/posts/hidden/">hidden</a></template>');
  await assert.rejects(cleanPublicOutput(dir), /내부 주소/);
  await save('index.html', '<private>unprocessed</private>');
  await assert.rejects(cleanPublicOutput(dir), /비공개 구간/);
});
