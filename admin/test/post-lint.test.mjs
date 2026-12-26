import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lintBody } from '../src/lib/post-lint.mjs';
import { serializePost, splitDocument } from '../src/lib/library.mjs';

test('front matter uses a stable order, retains extra metadata and omits missing fields', () => {
  const meta = { memo: '할  일', custom: { b: 2, a: 1 }, pubDate: '2026-03-01T10:00:00',
    description: '설명', mcategories: ['one'], categories: ['dev'], title: '제목' };
  const saved = splitDocument(serializePost(meta, '  작성  중  '));
  assert.deepEqual(saved, { meta, body: '  작성  중  ' });
  assert.deepEqual(Object.keys(saved.meta), ['title', 'categories', 'mcategories', 'description', 'pubDate', 'memo', 'custom']);
});

test('publishing cleans prose without rewriting markdown, line breaks or literal content', () => {
  const cases = [
    ['  한글   文  😀   \n\n  문단  둘\t', '한글 文 😀\n\n문단 둘'],
    ['\uFEFF  첫  글  \r\n\r\n\ta  b  ', '\uFEFF첫 글\r\n\r\na b'],
    ['  첫 줄  \n   다음 줄 \n   이어서   \n', '첫 줄  \n다음 줄\n이어서\n'],
    ['첫 줄\\\n  다음   줄', '첫 줄\\\n다음 줄'],
    ['  **두  칸**  뒤   `a  b`  끝  ', '**두 칸** 뒤 `a  b` 끝'],
    ['  [글  이름](<a  b> "몇  칸")  [[a  b|c  d]]  끝  ', '[글  이름](<a  b> "몇  칸") [[a  b|c  d]] 끝'],
    ['-  첫  항목  \n   이어서  작성\n   -  다음  항목', '-  첫 항목  \n   이어서 작성\n   -  다음 항목'],
    ['>  인용  문장\n>   이어서  작성', '>  인용 문장\n>   이어서 작성'],
    ['  설명  <kbd>  A  B  </kbd>   뒤  ', '설명 <kbd>  A  B  </kbd> 뒤'],
    ['  <Img\n    src="imgs/a  b.avif"\n    caption="두  칸"\n  />\n\n  본문   끝  ',
      '  <Img\n    src="imgs/a  b.avif"\n    caption="두  칸"\n  />\n\n본문 끝'],
  ];
  for (const [source, expected] of cases) {
    assert.equal(lintBody(source, 'test.mdx'), expected, source);
    assert.equal(lintBody(expected, 'test.mdx'), expected);
  }
  for (const source of [
    '```js\n  const  s = "a  b";  \n```\n',
    '<ImgCollage images={[{ src: "imgs/a  b.avif", caption: "a  b" }]} />',
    '<pre>  a  b   </pre>', '<YouTube id="abc" caption="a  b" />',
  ]) assert.equal(lintBody(source, 'test.mdx'), source);
  assert.equal(lintBody('    code   block   \n', 'test.md'), '    code   block   \n');
  assert.throws(() => lintBody('  글  <Img src="a"', 'test.mdx'), { status: 422 });
});

test('trim outer blank lines, clean blank lines and preserve literal blocks and spacing', () => {
  for (const [input, expected] of [
    ['\n\n문단\n\n\n', '문단\n'],
    ['   \n\t\n  첫  글\n  \n \t\n   다음  글\n   \n ', '첫 글\n\n\n다음 글\n'],
    ['\r\n   \r\n첫째\r\n \t\r\n둘째\r\n\r\n', '첫째\r\n\r\n둘째\r\n'],
    ['\n  첫째  \n둘째\n  \n  셋째', '첫째  \n둘째\n\n셋째'],
    ['\n- 첫째\n  \n- 둘째\n\n', '- 첫째\n\n- 둘째\n'],
    [' \n\n    \t', ''],
    ['\n  ```js\n  \n  code  \n  ```\n\n', '  ```js\n  \n  code  \n  ```\n'],
    ['\n<pre>\n   \n  raw  \n</pre>\n\n', '<pre>\n   \n  raw  \n</pre>\n'],
    ['\uFEFF\n \n  제목\n  \n', '\uFEFF제목\n'],
  ]) {
    const clean = lintBody(input, 'sample.mdx');
    assert.equal(clean, expected);
    assert.equal(lintBody(clean, 'sample.mdx'), clean);
  }
});

test('sort slugs without mutating selections or changing the primary gallery', () => {
  const meta = { title: '글', categories: ['z', 'd', 'a', 'b'], mcategories: ['web', 'daily-journal', 'japanese'] };
  const saved = splitDocument(serializePost(meta, '본문'));
  assert.deepEqual(saved.meta.categories, ['z', 'a', 'b', 'd']);
  assert.deepEqual(saved.meta.mcategories, ['daily-journal', 'japanese', 'web']);
  assert.deepEqual(meta.categories, ['z', 'd', 'a', 'b']);
  assert.equal(meta.mcategories[0], 'web');
});

test('draft and publication metadata trim only the outer edges of title and description', () => {
  const meta = { title: '　 제목  유지 \t', description: '\n 한  줄\n  두 번째 줄  \n', memo: ' 메모 ' };
  const { meta: saved, body } = splitDocument(serializePost(meta, '  본문  '));
  assert.equal(saved.title, '제목  유지');
  assert.equal(saved.description, '한  줄\n  두 번째 줄');
  assert.equal(saved.memo, meta.memo);
  assert.equal(body, '  본문  ');
  assert.equal(splitDocument(serializePost({ description: ' \t' }, '')).meta.description, '');
  assert.equal(splitDocument(serializePost({ title: ' 글 ' }, '')).meta.description, undefined);
});
