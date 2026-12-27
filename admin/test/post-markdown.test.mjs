import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { postMarkdownLanguage } from '../src/post-markdown.mjs';
import { parseBody } from '../src/lib/post-lint.mjs';
import { renderPreview } from '../src/lib/preview.mjs';

function spans(doc) {
  const state = EditorState.create({ doc, extensions: postMarkdownLanguage });
  const marks = [];
  syntaxTree(state).iterate({ enter({ name, from, to }) {
    if (name === 'StrongEmphasis' || name === 'Strikethrough') marks.push(doc.slice(from, to));
  } });
  return marks;
}

test('CJK punctuation uses the same emphasis boundaries in the editor, MDX and preview', async () => {
  for (const [marker, node, tag] of [['**', 'strong', 'strong'], ['~~', 'delete', 'del']]) {
    for (const [left, text, right] of [
      ['글', '(설명)', '자'], ['앞', '(예시)내용', ''], ['', '설명(끝)', '이다'],
      ['한글', '“인용”', '다'], ['文', '「引用」', 'です'], ['漢字', '（예）', '뒤'],
    ]) {
      const marked = marker + text + marker;
      const doc = left + marked + right;
      assert.deepEqual(spans(doc), [marked]);
      assert.ok(parseBody(doc, 'p.mdx').children[0].children.some(child => child.type === node));
      assert.ok((await renderPreview(doc)).sections[0].html.includes(left + '<' + tag + '>' + text + '</' + tag + '>' + right));
    }
  }
});

test('literal markers, code and conventional Markdown keep their boundaries', () => {
  const nested = '앞~~(**강조**)~~뒤';
  assert.deepEqual(spans(nested), ['~~(**강조**)~~', '**강조**']);
  assert.deepEqual(spans('**보통**과 ~~삭제~~'), ['**보통**', '~~삭제~~']);
  for (const doc of ['a**(text)**b', 'a~~(text)~~b', '앞~~ (내용) ~~뒤', '앞\\*\\*(내용)\\*\\*뒤',
    '앞\\~\\~(내용)\\~\\~뒤', '`글**(내용)**자`', '~~~md\n글~~(내용)~~자\n~~~']) {
    assert.deepEqual(spans(doc), [], doc);
  }
});
