import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lintBody, lintChanges, applyChanges, parseBody } from '../src/lib/post-lint.mjs';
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
    ['  첫 줄  \n   다음 줄 \n   이어서   \n', '첫 줄  \n다음 줄\n이어서'],
    ['첫 줄\\\n  다음   줄', '첫 줄\\\n다음 줄'],
    ['  **두  칸**  뒤   `a  b`  끝  ', '**두 칸** 뒤 `a  b` 끝'],
    ['  [글  이름](<a  b> "몇  칸")  [[a  b|c  d]]  끝  ', '[글  이름](<a  b> "몇  칸") [[a  b|c  d]] 끝'],
    ['-  첫  항목  \n   이어서  작성\n   -  다음  항목', '- 첫 항목  \n  이어서 작성\n  - 다음 항목'],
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
    '```js\n  const  s = "a  b";  \n```',
    '<ImgCollage images={[{ src: "imgs/a  b.avif", caption: "a  b" }]} />',
    '<pre>  a  b   </pre>', '<YouTube id="abc" caption="a  b" />',
  ]) assert.equal(lintBody(source, 'test.mdx'), source);
  assert.equal(lintBody('    code   block   \n', 'test.md'), '    code   block   ');
  assert.throws(() => lintBody('  글  <Img src="a"', 'test.mdx'), { status: 422 });
});

test('remove even a single final line ending and leave other whitespace intact', () => {
  for (const path of ['post.md', 'post.mdx']) {
    for (const ending of ['\n', '\r\n', '\r', '\n \t\n\n', '\r\n\t']) {
      const edits = lintChanges('본문' + ending, path);
      assert.deepEqual(edits, [{ from: 2, to: 2 + ending.length, insert: '' }]);
    }
    for (const text of ['본문', '첫째\n둘째', '본문\n\u3000', '본문\n\u00a0', '~~~\n미완성\n\n']) {
      assert.deepEqual(lintChanges(text, path), []);
    }
  }
});

test('trim outer blank lines, clean blank lines and preserve literal blocks and spacing', () => {
  for (const [input, expected] of [
    ['\n\n문단\n\n\n', '문단'],
    ['   \n\t\n  첫  글\n  \n \t\n   다음  글\n   \n ', '첫 글\n\n\n다음 글'],
    ['\r\n   \r\n첫째\r\n \t\r\n둘째\r\n\r\n', '첫째\r\n\r\n둘째'],
    ['\n  첫째  \n둘째\n  \n  셋째', '첫째  \n둘째\n\n셋째'],
    ['\n- 첫째\n  \n- 둘째\n\n', '- 첫째\n\n- 둘째'],
    [' \n\n    \t', ''],
    ['\n  ```js\n  \n  code  \n  ```\n\n', '  ```js\n  \n  code  \n  ```'],
    ['\n<pre>\n   \n  raw  \n</pre>\n\n', '<pre>\n   \n  raw  \n</pre>'],
    ['\uFEFF\n \n  제목\n  \n', '\uFEFF제목'],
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

test('marker spacing preserves list structure, task checkboxes and literal content', () => {
  const shape = node => [node.type, node.checked, node.type === 'code' ? node.value : null, node.children?.filter(child => child.type !== 'text' || child.value.trim()).map(shape)];
  for (const [source, expected] of [
    ['3.  내용', '3. 내용'],
    ['3.  내용\n   \n   문단  둘', '3. 내용\n\n문단 둘'],
    ['-   첫째\n  +   둘째', '-   첫째\n  + 둘째'],
    ['-   첫째\n  > 인용문', '-   첫째\n  > 인용문'],
    ['-   첫째\n  ---', '-   첫째\n  ---'],
    ['-  [x] \n   내용  정리', '- [x] \n  내용 정리'],
    ['-   a\n    -   b\n      + c', '- a\n  -   b\n    + c'],
    ['10)   **항목**  뒤  ', '10) **항목** 뒤'],
    ['+   a\n    -   b\n        2.  c', '+ a\n  - b\n    2. c'],
    ['-   [x]   완료  항목\n-  [ ]  **할  일**', '- [x] 완료 항목\n- [ ] **할 일**'],
    ['> -  항목\n>    하위  내용', '> - 항목\n>   하위 내용'],
    ['-  a\n    \n   -  b', '- a\n\n  - b'],
    ['-   a\n  -  b', '-   a\n  - b'],
    ['-  첫째\r\n   -   둘째\r\n       다음', '- 첫째\r\n  - 둘째\r\n    다음'],
    ['1.  ~~~js\n    let  x = 2;\n    ~~~', '1. ~~~js\n   let  x = 2;\n   ~~~'],
    ['*  `a  b`  [[글|별  칭]]', '* `a  b` [[글|별  칭]]'],
    ['-  -  자식\n      연속', '- - 자식\n    연속'],
    ['##   이름  **두  칸**  ###  ', '## 이름 **두 칸** ###'],
    ['<Fold title="제목  유지">\n\n3.   본문  정리\n\n</Fold>', '<Fold title="제목  유지">\n\n3. 본문 정리\n\n</Fold>'],
    ['3.  문단    \n    이어지는  줄', '3. 문단  \n   이어지는 줄'],
  ]) {
    const changes = lintChanges(source, 'post.mdx');
    const result = applyChanges(source, changes);
    assert.equal(result, expected, source);
    assert.equal(lintBody(result, 'post.mdx'), result);
    assert.deepEqual(shape(parseBody(result, 'post.mdx')), shape(parseBody(source, 'post.mdx')));
  }
  const literal = '1.     code  block\n       keep  spacing';
  assert.equal(lintBody(literal, 'post.md'), literal);
});

test('blank lines in fenced code retain only their literal indentation when a list moves', () => {
  for (const [prefix, indent] of [['-   ', '  '], ['3.  ', '   '], ['-   -  ', '    ']]) {
    const before = ' '.repeat(prefix.length);
    for (const spaces of ['', ' ', before.slice(1), before, before + '   ']) {
      const code = (marker, padding, blank) => [marker + '~~~', padding + 'a', blank, padding + 'b', padding + '~~~'].join('\n');
      const original = code(prefix, before, spaces);
      const cleaned = lintBody(original, 'post.mdx');
      const value = s => {
        let node = parseBody(s, 'post.mdx');
        while (node.children) node = node.children[0];
        assert.equal(node.type, 'code');
        return node.value;
      };
      assert.equal(value(cleaned), value(original), original);
      assert.equal(cleaned, code(prefix.replace(/ +/g, ' '), indent,
        spaces.slice(0, indent.length) + spaces.slice(before.length)));
      assert.equal(lintBody(cleaned, 'post.mdx'), cleaned);
    }
  }
});

test('separate headings, code and standalone components once without changing prose breaks', () => {
  const code = '```js title="a  b"\n  x  = 1;\n\n## example\n<Img />\n```';
  const image = '<Img\n  src="imgs/a  b.avif"\n  caption="a  b"\n/>';
  const collage = '<ImgCollage images={[{ src: "imgs/test.avif" }]} />';
  const video = '<YouTube id="123456789ab" />';
  const fold = '<Fold title="내용">\n첫째\n## 안쪽\n둘째\n</Fold>';
  const compact = '<Fold>한 줄</Fold>';
  for (const [before, expected] of [
    ['첫 줄\n둘째 줄\n## 제목\n다음 줄\n마지막', '첫 줄\n둘째 줄\n\n## 제목\n\n다음 줄\n마지막'],
    ['# 제목\n## 둘\n\n \t\n\n### 셋\n', '# 제목\n\n## 둘\n\n### 셋'],
    ['제목\n===\n글', '제목\n===\n\n글'],
    ['앞\n~~~\na\n~~~\n뒤', '앞\n\n~~~\na\n~~~\n\n뒤'],
    ['앞\n'+code+'\n'+image+'\n'+collage+'\n'+video+'\n뒤', ['앞',code,image,collage,video,'뒤'].join('\n\n')],
    ['앞\n'+fold+'\n뒤', '앞\n\n<Fold title="내용">\n첫째\n\n## 안쪽\n\n둘째\n</Fold>\n\n뒤'],
    ['앞  \n  '+compact+'   \n   뒤', ['앞',compact,'뒤'].join('\n\n')],
    ['앞\n\n\n'+compact+'\n\n\n뒤', ['앞',compact,'뒤'].join('\n\n')],
    ['\uFEFF<Img/>\n글', '\uFEFF<Img/>\n\n글'],
    ['<Img/> <Img/>', '<Img/>\n\n<Img/>'],
    ['앞\n'+compact+'\n'+compact+'\n뒤', ['앞',compact,compact,'뒤'].join('\n\n')],
    ['\uFEFF앞\r\n##   제목  \r\n  글\r\n<Img/>\r\n끝', '\uFEFF앞\r\n\r\n## 제목\r\n\r\n글\r\n\r\n<Img/>\r\n\r\n끝'],
    ['\n\n## 제목\n\n\n\n글\n<Img />\n\n', '## 제목\n\n글\n\n<Img />'],
    ['- 하나\n- 둘\n## 제목\n> 인용', '- 하나\n- 둘\n\n## 제목\n\n> 인용'],
    ['글\n\n\n다음\n<Img/>\n끝', '글\n\n\n다음\n\n<Img/>\n\n끝'],
  ]) {
    const result = applyChanges(before, lintChanges(before, 'test.mdx'));
    assert.equal(result, expected, before);
    assert.deepEqual(lintChanges(result, 'test.mdx'), [], before);
  }
  assert.equal(lintBody('앞\n'+code+'\n뒤', 'test.md'), '앞\n\n'+code+'\n\n뒤');
});

test('do not split inline markup, raw HTML, list items or quoted blocks', () => {
  for (const source of [
    '앞\n`본문`\n<kbd>키</kbd>\n<mark>표시</mark>\n<br />\n뒤',
    '글 <Img src="a" /> 끝\n<Fold>내용</Fold> 옆',
    '문장\n다음\n\n\n다른 문단',
    '> [!note]\n> ## 제목\n> 내용\n> ~~~\n> 예시\n> ~~~',
    '- 항목\n  ## 제목\n  본문\n  <Img />\n  다음',
    '<pre>\n## 제목\n내용\n</pre>',
    '~~~\n## 제목\n<Img />\n~~~',
  ]) assert.deepEqual(lintChanges(source, 'test.mdx'), [], source);
});
