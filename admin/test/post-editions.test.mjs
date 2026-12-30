import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editionSource, selectPost } from '../../src/lib/post-editions.mjs';
import { serializePost, splitDocument } from '../src/lib/library.mjs';

const meta = {
  title: 'Public', description: 'Shared with readers', categories: ['dev'], image: 'cover.png',
  pubDate: '2026-12-29T18:00:00', private: true,
  personal: { title: 'Personal', description: 'A diary', body: '# Only me\n\n---\n\n<Img src="imgs/private.png" />' },
};
const source = serializePost(meta, 'Public text\n');

test('public MDX contains no alternate content and personal MDX does not inherit the cover', () => {
  const text = editionSource(source, false);
  assert.doesNotMatch(text, /personal|Only me|private\.png|diary/i);
  const original = splitDocument(text);
  assert.equal(original.meta.image, 'cover.png');
  assert.equal(original.body, 'Public text\n');
  const own = splitDocument(editionSource(source, true));
  assert.equal(own.meta.private, true);
  assert.equal(own.meta.title, 'Personal');
  assert.equal(own.meta.description, 'A diary');
  assert.equal(own.meta.image, undefined);
  assert.equal(own.body, meta.personal.body);
  assert.deepEqual(own.meta.categories, ['dev']);
  assert.equal(own.meta.pubDate, meta.pubDate);
});

test('alternate fields cannot override visibility, dates, gallery membership or slug', () => {
  const personal = { ...meta.personal, private: false, slug: 'other', categories: [], pubDate: 'invalid' };
  const { data } = selectPost({ data: { ...meta, personal } }, true);
  assert.equal(data.private, true);
  assert.equal(data.slug, undefined);
  assert.equal(data.pubDate, meta.pubDate);
  assert.deepEqual(data.categories, ['dev']);
  assert.equal(data.personal, undefined);
  assert.equal(editionSource('---\ntitle: A\n---\nSame', true), '---\ntitle: A\n---\nSame');
});

test('inline sections are removed before collection and MDX rendering, including nested blocks', () => {
  const header = '---\r\ntitle: Shared\r\n---\r\n';
  const body = '전<private>메모 **강조**</private>후\r\n\r\n<private>\r\n\r\n## 숨김\r\n\r\n<Img src="imgs/hidden.png" />\r\n\r\n내용<private>중첩</private>\r\n\r\n</private>\r\n\r\n끝';
  const input = { data: {}, body };
  for (const personal of [true, false]) {
    const selected = selectPost(input, personal).body;
    assert.equal(editionSource(header + body, personal), header + selected);
    assert.doesNotMatch(selected, /private/);
    if (personal) assert.equal(selected, body.replace(/<\/?private>/g, ''));
    else assert.equal(selected, '전후\r\n\r\n\r\n\r\n끝');
  }
  assert.equal(selectPost({ ...input, data: meta }, true).body, meta.personal.body);
  assert.doesNotMatch(selectPost({ ...input, data: meta }, false).body, /메모|숨김|hidden/);
});

test('private syntax is literal only in code, invalid boundaries stop publishing', () => {
  const code = '\x60<private>예</private>\x60\n\n~~~mdx\n<private>\n~~~\n\n';
  const text = '\uFEFF😀<private>비밀</private>공개';
  assert.equal(editionSource(text, false), '\uFEFF😀공개');
  assert.equal(editionSource(code + 'a<private>비밀</private>b', false), code + 'ab');
  for (const body of ['<private>누락', '닫기</private>', '<Private>오타</Private>', '<private />',
    '<private key="a">속성</private>', '<Img alt="<private>노출</private>" />']) {
    assert.throws(() => editionSource(body, false), /비공개 구간/);
  }
});

test('unclosed code fences cannot swallow a private section on either build path', () => {
  const marker = '<private>개인 메모</private>';
  for (const fence of ['~~~', '\x60\x60\x60']) {
    const code = fence + 'md\r\nexample\r\n' + marker;
    for (const suffix of ['', '\r\n', '\r\ntext' + fence, '\r\n' + fence.slice(1)]) {
      const body = code + suffix;
      assert.throws(() => editionSource(body, false), /코드 블록/);
      assert.throws(() => selectPost({ data: {}, body }, false), /코드 블록/);
    }
    const closed = code + '\r\n' + fence + '\r\n';
    assert.equal(editionSource(closed + marker, false), closed);
    const quoted = '> ' + fence + '\n> ' + marker + '\n> ' + fence;
    assert.equal(editionSource(quoted, false), quoted);
  }
});
