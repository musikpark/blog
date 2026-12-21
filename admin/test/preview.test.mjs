import assert from 'node:assert/strict';
import { test } from 'node:test';
import { imagePath, previewText, renderPreview } from '../src/lib/preview.mjs';

test('preview keeps article-wide headings, links and notes across literal media blocks', async () => {
  const body = [
    '## 제목', '[[hello-blog|링크]]와 각주[^1]', '<YouTube id="F1j1Zx0mXME" start={25} />',
    '### 다음', '> [!TIP] 도움말\n> 내용', '[^1]: 주석', '[^unused]: 참고 문헌',
  ].join('\n\n');
  const { sections, headings } = await renderPreview(body);
  assert.equal(sections[0].block.props.start, 25);
  assert.deepEqual(headings.map(h => h.text), ['제목', '다음', '비고']);
  assert.match(sections[0].html, /href="\/posts\/hello-blog\/"/);
  const hash = sections[0].html.match(/href="#([^"]+)".+data-footnote-ref/)[1];
  assert.ok(sections[1].html.includes('id="' + hash + '"'));
  assert.match(sections[1].html, /footnote-unreferenced/);
  assert.match(sections[1].html, /class="callout"/);
});

test('preview sanitizes article and caption markup and leaves examples as code', async () => {
  const text = '<script>bad()</script>\n\n<kbd onclick="bad()">A</kbd> [link](javascript:bad)';
  for (const html of [await previewText(text), (await renderPreview(text)).sections[0].html]) {
    assert.doesNotMatch(html, /<script|onclick|javascript:/i);
    assert.match(html, /<kbd>A<\/kbd>/);
  }
  const example = '~~~jsx title="sample.jsx"\n<Img src="test.png" />\n~~~';
  const { sections } = await renderPreview(example + '\n\n<Img src={run()} />');
  assert.equal(sections.length, 2);
  assert.match(sections[0].html, /expressive-code/);
  assert.match(sections[0].html, /sample\.jsx/);
  assert.ok(sections[0].block.warning);
});

test('preview image access stays within raster image directories', () => {
  assert.ok(imagePath('imgs/a photo.png'));
  assert.ok(imagePath('uploads/서울 야경.JPEG'));
  assert.equal(imagePath('a photo.png'), imagePath('imgs/a photo.png'));
  for (const path of ['../access-key', 'imgs/../file.png', 'imgs/..\\a.jpg', 'file.svg',
    'uploads/../private.png', 'uploads/a/b.png', 'uploads/.secret.png', 'https://example.org/image.png', '/etc/passwd']) {
    assert.equal(imagePath(path), undefined);
  }
});
