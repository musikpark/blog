import test from 'node:test';
import assert from 'node:assert/strict';
import { Compartment, EditorState } from '@codemirror/state';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { liveTables, tableField } from '../src/live-tables.mjs';
import { readTable, tableText, encodeCell } from '../src/table-markdown.mjs';
import { cellInput } from '../src/render-images.mjs';
import { lintBody } from '../src/lib/post-lint.mjs';

const raw = '|  A  |  B  |  C  | D|\n| ------ |:--|:----:|--:|\n|  C   D  |  E  |  | a\\|b |';
const clean = '| A | B | C | D |\n| --- | :--- | :---: | ---: |\n| C   D | E |  | a\\|b |';

test('compact table formatting retains alignment, escaped pipes, cell content and line endings', () => {
  assert.equal(tableText(readTable(raw)), clean);
  assert.equal(lintBody(raw, 'a.mdx'), clean);
  assert.equal(lintBody(clean, 'a.mdx'), clean);
  assert.equal(lintBody('a|b\n--|--\nx|y', 'a.mdx'), '| a | b |\n| --- | --- |\n| x | y |');
  assert.equal(lintBody(raw.replaceAll('\n', '\r\n'), 'a.md'), clean.replaceAll('\n', '\r\n'));
  assert.equal(encodeCell('값|a\nb\\|c'), '값\\|a<br />b\\|c');
  const fence = '~~~md\n' + raw + '\n~~~';
  assert.equal(lintBody(fence, 'a.mdx'), fence);
  assert.equal(readTable('a|b\n--|--\nx|y|z'), undefined);
  const mdx = '| `abc` | <kbd>한</kbd> |\n|---|---|\n| [[slug\\|제목]] | 첫<br />둘 |';
  assert.equal(lintBody(mdx, 'a.mdx'), mdx.replace('|---|---|', '| --- | --- |'));
});

test('only actual break tags become newlines when reopening a cell', () => {
  const literal = '`<br />` [링크](/about/ "<br />") \\<br />';
  assert.equal(cellInput(literal), literal);
  for (const text of ['- 첫째\n- 둘째', '1. 하나\n2. 둘', '<mark>첫 줄\n둘째 줄</mark>', literal + '\n다음']) {
    assert.equal(cellInput(encodeCell(text)), text);
  }
});

test('only top-level tables are widgets, without consuming adjacent MDX or editing the document', () => {
  const toggle = new Compartment();
  const doc = '본문\n\n' + raw + '\n<Img src="imgs/a.jpg" />\n\n~~~md\n' + raw + '\n~~~\n\n' + clean;
  let state = EditorState.create({doc, extensions: [markdownLanguage, toggle.of(liveTables)]});
  const tables = () => state.field(tableField);
  assert.equal(tables().size, 2);
  assert.equal(tables().iter().value.widget.raw, raw);
  const last = tables().iter(doc.length).value.widget;
  state = state.update({ changes: { from: 0, insert: '앞' } }).state;
  assert.equal(tables().iter(state.doc.length).value.widget, last);
  state = state.update({ effects: toggle.reconfigure([]) }).state;
  assert.equal(state.field(tableField, false), undefined);
  assert.equal(state.doc.toString(), '앞' + doc);
});
