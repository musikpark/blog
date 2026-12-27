import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { postMarkdownLanguage } from '../src/post-markdown.mjs';
import { fenceAt, formatInfo, insertFence, parseInfo } from '../src/code-blocks.mjs';
import { renderPreview } from '../src/lib/preview.mjs';

test('editing a nested fence only replaces its info string', () => {
  const doc = '> ~~~js title="one file.js" ins="foo bar" {3} {5} /a b/ wrap=false\n>   hello\n> ~~~\n\nend';
  const state = EditorState.create({ doc, extensions: postMarkdownLanguage });
  const { from, to, info } = fenceAt(state, doc.indexOf('hello'));
  const parsed = parseInfo(info);
  assert.equal(parsed.values.title, 'one file.js');
  assert.equal(parsed.values.mark, '3');
  assert.equal(parsed.values.wrap, false);
  assert.equal(formatInfo(parsed, parsed.values), info);
  const insert = formatInfo(parsed, { ...parsed.values, title: 'changed.js', mark: '1-2' });
  const result = state.update({ changes: { from, to, insert } }).state.sliceDoc();
  assert.equal(result, doc.replace('one file.js', 'changed.js').replace('{3}', '{1-2}'));
  assert.equal(fenceAt(state, doc.length), null);
});

test('wrapping a selection protects nested fences and selects a placeholder for empty blocks', () => {
  const doc = 'one\n```\nthree\nend';
  const state = EditorState.create({ doc, selection: { anchor: 0, head: doc.indexOf('end') } });
  const wrapped = state.update(insertFence(state, 'md')).state;
  assert.equal(wrapped.sliceDoc(), '````md\none\n```\nthree\n````\n\nend');
  const empty = EditorState.create();
  const next = empty.update(insertFence(empty, '')).state;
  const { from, to } = next.selection.main;
  assert.equal(next.sliceDoc(from, to), '코드');
});

test('preview shows the language, code options and escaped title without changing other blocks', async () => {
  const parsed = parseInfo('js');
  const title = 'C:\\test\\file "a" and \'b\'';
  const info = formatInfo(parsed, { ...parsed.values, title, mark: '1', ins: '2', del: '3',
    word: 'value', collapse: '2-3', showLineNumbers: true, wrap: true });
  assert.equal(parseInfo(info).values.title, title);
  const { sections } = await renderPreview('~~~' + info + '\nlet value = 0;\nvalue++;\nvalue--;\n~~~\n\n~~~ts frame="none"\nx\n~~~');
  const [js, ts] = sections[0].html.split('<pre data-language="ts"');
  assert.ok(js.includes(title));
  assert.match(js, /class="code-language">JavaScript</);
  for (const marker of ['mark', 'ins', 'del']) assert.ok(js.includes('ec-line highlight ' + marker));
  assert.ok(js.includes('2줄 접힘') && js.includes('class="ln"') && js.includes('class="wrap"') && js.includes('<mark>'));
  assert.doesNotMatch(js, />TypeScript</);
  assert.doesNotMatch(ts, /class="ln"/);
});

test('a path ending in a backslash does not swallow following options', () => {
  const parsed = parseInfo('js');
  const title = 'C:\\project\\';
  const next = { ...parsed.values, title, frame: 'terminal', wrap: true };
  assert.deepEqual(parseInfo(formatInfo(parsed, next)).values, next);
});
