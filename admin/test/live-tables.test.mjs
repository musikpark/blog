import { tableSpans } from '../../src/lib/table-spans.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Compartment, EditorState } from '@codemirror/state';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { liveTables, tableField } from '../src/live-tables.mjs';
import { readTable, tableRow, tableText, encodeCell, deleteTableRange, clearCells, copyCells, writeCells, readCells, pasteCells, mergeCells, expandRange } from '../src/table-markdown.mjs';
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

test('Delete removes only complete rows or columns, retaining alignment and the header', () => {
  const data = readTable(raw + '\n| short |\n| 1 | 2 | 3 | 4 |');
  const range = { top: 0, bottom: 3, left: 1, right: 2 };
  const columns = deleteTableRange(data, range);
  assert.equal(columns, '| A | D |\n| --- | ---: |\n| C   D | a\\|b |\n| short |  |\n| 1 | 4 |');
  assert.equal(lintBody(columns, 'blog.mdx'), columns);
  const rows = { top: 1, bottom: 2, left: 0, right: 3 };
  assert.equal(deleteTableRange(data, rows), clean.split('\n').slice(0, 2).join('\n') + '\n| 1 | 2 | 3 | 4 |');
  assert.equal(deleteTableRange(data, { ...range, left: 0, right: 3 }), undefined);
  assert.equal(deleteTableRange(data, { ...range, top: 1 }), clearCells(data, { ...range, top: 1 }));
  assert.equal(data.rows.length, 4);
  assert.equal(data.align.length, 4);
});

test('clipboard preserves Markdown, empty cells and breaks while expanding the table', () => {
  const data = readTable(raw + '\n| short | A<br />B |');
  const range = { top: 1, bottom: 2, left: 1, right: 3 };
  const cells = copyCells(data, range);
  assert.deepEqual(cells, [['E', '', 'a\\|b'], ['A<br />B', '', '']]);
  const store = new Map();
  const clip = { setData: (k, v) => store.set(k, v), getData: k => store.get(k) || '' };
  writeCells(clip, cells);
  assert.deepEqual(readCells(clip, false), cells);
  assert.equal(clip.getData('text/plain'), 'E\t\ta\\|b\nA<br />B\t\t');
  const pasted = readTable(pasteCells(data, 2, 3, cells));
  assert.equal(pasted.width, 6);
  assert.equal(pasted.rows.length, 4);
  assert.deepEqual(copyCells(pasted, { top: 2, bottom: 3, left: 3, right: 5 }), cells);
  assert.deepEqual(pasted.align, [...data.align, '', '']);
  store.clear();
  clip.setData('text/plain', 'line\nbreak');
  assert.equal(readCells(clip, false), undefined);
  clip.setData('text/plain', 'a|b\tc\r\nd\te\r\n');
  assert.equal(readTable(pasteCells(data, 1, 1, readCells(clip, false))).rows[1][1], 'a\\|b');
  assert.equal(pasteCells(data, 0, 0, [Array(50001).fill('')]), undefined);
});

test('merged cells round trip through MDX lint and article preview', async () => {
  const { renderPreview } = await import('../src/lib/preview.mjs');
  const data = readTable('A|B|C\n---|---|---\n**첫째**|둘째|D\n세로|x\\|y|E');
  const range = { top: 1, bottom: 2, left: 0, right: 1 };
  const merged = mergeCells(data, range);
  assert.equal(lintBody(merged, 'example.mdx'), merged);
  const parsed = readTable(merged);
  assert.deepEqual(tableSpans(parsed.rows), [range]);
  assert.equal(parsed.rows[1][0], '**첫째**<br />둘째<br />세로<br />x\\|y');
  assert.deepEqual(parsed.rows[2], ['^^','^^','E']);
  const { sections } = await renderPreview(merged);
  assert.match(sections[0].html, /<td colspan="2" rowspan="2"><strong>첫째<\/strong>/);
  assert.doesNotMatch(sections[0].html, /\^\^|&lt;&lt;/);
  const split = readTable(mergeCells(parsed, range, true));
  assert.equal(split.rows[1][0], parsed.rows[1][0]);
  assert.deepEqual(split.rows[2], ['', '', 'E']);
  assert.equal(mergeCells(data, { ...range, top: 0 }), undefined);
  assert.deepEqual(tableSpans([['H'], ['^^']]), []);
  assert.deepEqual(tableSpans([['H','\\<\\<'],['P','\\<\\<'],['^^','Q']]),
    [{ top: 0, bottom: 0, left: 0, right: 1 },{ ...range, bottom: 1 }]);
});

test('selection expands to entire spans and partial paste clears orphan markers', () => {
  const bounds = { top: 1, bottom: 2, left: 0, right: 1 };
  const other = { top: 2, bottom: 3, left: 2, right: 2 };
  assert.deepEqual(expandRange({ top: 1, bottom: 1, left: 1, right: 2 }, [other, bounds]),
    { top: 1, bottom: 3, left: 0, right: 2 });
  const data = readTable(mergeCells(readTable('H|K\n---|---\nA|B\nC|D'), bounds));
  const changed = readTable(pasteCells(data, 2, 1, [['new']]));
  assert.equal(changed.rows[1][0], data.rows[1][0]);
  assert.deepEqual(changed.rows[2], ['', 'new']);
  assert.deepEqual(tableSpans(changed.rows), []);
});

test('single row edits match full serialization with short rows and escaped pipes', () => {
  const data = readTable(raw + '\n| hi |\n|  |');
  const lines = tableText(data).split('\n');
  data.rows.forEach((row, i) => {
    assert.equal(tableRow(row, data.width), lines[i ? i + 1 : 0]);
  });
});
