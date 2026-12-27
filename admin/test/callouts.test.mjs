import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { calloutEdit, calloutColor, callouts } from '../src/callouts.mjs';
import { renderPreview } from '../src/lib/preview.mjs';
import { lintBody } from '../src/lib/post-lint.mjs';

function insert(doc, anchor, head = anchor) {
  const state = EditorState.create({ doc, selection: { anchor, head } });
  return state.update(calloutEdit(state, 'note', '-', '  참고  ')).state;
}

test('insert a standalone callout with editable content, even in the middle of a paragraph', () => {
  for (const [text, pos, expected] of [
    ['', 0, '> [!note]- 참고\n> 내용'],
    ['앞뒤', 1, '앞\n\n> [!note]- 참고\n> 내용\n\n뒤'],
    ['앞\n\n뒤', 2, '앞\n\n> [!note]- 참고\n> 내용\n\n뒤'],
    ['> 앞\n\n> 뒤', 4, '> 앞\n\n> [!note]- 참고\n> 내용\n\n> 뒤'],
  ]) {
    const state = insert(text, pos);
    assert.equal(state.doc.toString(), expected);
    const {from, to} = state.selection.main;
    assert.equal(state.sliceDoc(from, to), '내용');
  }
});

test('wrap multiple paragraphs, lists, code and nested quotes without consuming the following line', async () => {
  const body = '첫째\n\n- 항목\n  - 하위\n\n~~~js\nlet  x = 1;\n~~~\n\n> [!tip]+ 팁\n> 안쪽';
  const state = insert('앞\n' + body + '\n뒤', body.length + 3, 2);
  const doc = state.doc.toString();
  assert.equal(doc, '앞\n\n> [!note]- 참고\n> 첫째\n>\n> - 항목\n>   - 하위\n>\n> ~~~js\n> let  x = 1;\n> ~~~\n>\n> > [!tip]+ 팁\n> > 안쪽\n\n뒤');
  assert.equal(lintBody(doc, 'p.mdx'), doc);
  const html = (await renderPreview(doc)).sections.map(s => s.html).join('');
  assert.match(html, /data-callout="note"/);
  assert.match(html, /data-callout="tip"/);
  assert.match(html, /<p>뒤<\/p>/);
});

test('all callout types, fold modes and aliases match preview and editor colors', async () => {
  const state = EditorState.create({doc:'설명', selection:{anchor:0, head:2}});
  for (const [type, , color, ...aliases] of callouts) {
    for (const key of [type, ...aliases]) {
      assert.equal(calloutColor('> [!' + key.toUpperCase() + ']- 제목'), color);
      for (const mode of ['', '+', '-']) {
        const doc = state.update(calloutEdit(state, key, mode, ' ')).state.doc.toString();
        assert.equal(doc, '> [!' + key + ']' + mode + '\n> 설명');
        const {html} = (await renderPreview(doc)).sections[0];
        const start = html.slice(0, html.indexOf('>') + 1);
        assert.match(start, /class="callout"/);
        assert.equal(start.startsWith('<details'), !!mode);
        assert.equal(start.includes(' open'), mode === '+');
        assert.ok(html.includes('설명'));
      }
    }
  }
  for (const value of ['> 일반 인용', '> [!unknown]', '> 문장 [!note]', '> [!tip']) {
    assert.ok(!calloutColor(value));
  }
});
