import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorState } from '@codemirror/state';
import { postMarkdownLanguage } from '../src/post-markdown.mjs';
import { blockField, liveBlocks, toggleFold } from '../src/live-blocks.mjs';
import { mediaFocus } from '../src/live-images.mjs';
import { previewCode } from '../src/lib/preview.mjs';

const create = doc => EditorState.create({ doc, extensions: [postMarkdownLanguage, liveBlocks] });
const field = state => state.field(blockField);
const update = (state, spec) => state.update(spec).state;

test('Fold toggling is local, respects defaults, and survives edits before nested blocks', () => {
  const doc = 'intro\n<Fold title="A &amp; B" open={false}>\n<Fold open>\n**inside**\n</Fold>\n</Fold>';
  let state = create(doc);
  assert.equal(field(state).blocks[0].title, 'A & B');
  assert.equal(field(state).decorations.size, 1);
  assert.equal(field(state).wrappers.size, 0);
  state = update(state, { effects: toggleFold.of({ from: 6, open: true }) });
  assert.equal(state.doc.toString(), doc);
  assert.equal(field(state).wrappers.size, 2);
  state = update(state, { changes: { from: 0, insert: '!' } });
  assert.equal(field(state).wrappers.size, 2);
  state = update(state, { effects: mediaFocus(true), selection: { anchor: 7 } });
  assert.equal(field(state).wrappers.size, 1);
  assert.equal(state.doc.toString(), '!' + doc);
});

test('fenced examples stay literal, incomplete tags and fences never hide text', () => {
  const raw = '~~~md\n<Fold>\ntext\n</Fold>\n~~~';
  assert.equal(field(create(raw)).blocks.length, 1);
  for (const doc of ['<Fold>\ntext', raw.slice(0,-3), '<Fold title={expr}>\nx\n</Fold>', '<Fold />\nx\n</Fold>']) {
    assert.equal(field(create(doc)).decorations.size, 0);
  }
});

test('a code block inside Fold reveals its source on focus and reuses unaffected content', () => {
  const doc = 'intro\n<Fold open>\n~~~js\nconst n = 1;\n~~~\n</Fold>';
  let state = create(doc);
  const code = field(state).blocks[1];
  assert.equal(field(state).decorations.size, 3);
  state = update(state, { effects: mediaFocus(true), selection: { anchor: code.from + 1 } });
  assert.equal(field(state).decorations.size, 2);
  state = update(state, { changes: { from: 0, insert: 'x' } });
  assert.equal(field(state).blocks[1].widget, code.widget);
  state = update(state, { changes: { from: doc.indexOf('1;') + 1, insert: '2' } });
  assert.match(field(state).blocks[1].widget.source, /21;/);
  state = update(state, { effects: mediaFocus(false) });
  assert.equal(field(state).decorations.size, 3);
});

test('live renderer preserves frame, lines, highlights and collapse, and never renders draft HTML', async () => {
  assert.equal(await previewCode('<b>raw</b>'), null);
  assert.equal(await previewCode('~~~js\nx\n~~~\n\ntext'), null);
  const result = await previewCode('~~~js title="app.js<script>" showLineNumbers {1} collapse={2-3}\n<script>alert(1)</script>\ny\nz\n~~~');
  assert.match(result, /app\.js/);
  assert.match(result, /code-language">JavaScript/);
  assert.match(result, /class="ln"/);
  assert.match(result, /ec-line highlight/);
  assert.match(result, /<details/);
  assert.doesNotMatch(result, /<script/i);
});
