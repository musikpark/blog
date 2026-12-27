import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { history, undo } from '@codemirror/commands';
import { postMarkdownLanguage } from '../src/post-markdown.mjs';
import { runCommand, searchCommands, slashTarget } from '../src/slash-commands.mjs';

function stateAt(doc, anchor = doc.length) {
  return EditorState.create({ doc, selection: { anchor }, extensions: [postMarkdownLanguage, history()] });
}

test('only a standalone command in prose is eligible', () => {
  assert.deepEqual(slashTarget(stateAt('본문\n/코드')), { from: 3, to: 6, query: '코드' });
  for (const doc of ['http://site/code', '단어 /표', '1/2', '//', '/etc/hosts', '    /code', '~~~js\n/code',
    '<!--\n/code', '<Img\n/table', '<pre>\n/table', '| a | b |\n| --- | --- |\n/table', '[x](\n/table']) {
    assert.equal(slashTarget(stateAt(doc)), undefined, doc);
  }
  assert.equal(slashTarget(stateAt('/code.js', 5)), undefined);
});

test('Korean names and case-insensitive aliases have exact match priority', () => {
  const commands = searchCommands('');
  assert.equal(new Set(commands.map(item => item.hint)).size, commands.length);
  for (const item of commands) {
    for (const query of [item.title.replaceAll(' ', ''), item.hint.slice(1).toUpperCase()]) {
      assert.equal(searchCommands(query)[0], item, query);
    }
  }
  assert.equal(searchCommands('코드')[0].action, 'insert-code-block');
  assert.equal(searchCommands('이미지')[0].action, 'insert-images');
  assert.equal(searchCommands('링크')[0].action, 'link');
  assert.deepEqual(searchCommands('unknown'), []);
});

test('direct edits replace only the command and preserve surrounding lines and undo', () => {
  for (const [query, result] of [['h2', '## '], ['todo', '- [ ] '], ['hr', '\n---\n'],
    ['wiki', '[[slug]]'], ['link', '[링크 이름](https://)']]) {
    const text = '앞\n/' + query + '\n뒤';
    const view = { state: stateAt(text, text.indexOf('\n뒤')), dispatch: tr => { view.state = view.state.update(tr).state; } };
    runCommand(view, slashTarget(view.state), searchCommands(query)[0].action);
    assert.equal(view.state.sliceDoc(), '앞\n' + result + '\n뒤');
    assert.ok(undo(view));
    assert.equal(view.state.sliceDoc(), text);
  }
});

test('table and fold replace the command in a single undoable edit', async () => {
  const { insertTable } = await import('../src/live-tables.mjs');
  const { insertFold } = await import('../src/writing-tools.mjs');
  const blockCommands = { 'insert-table': insertTable, 'insert-fold': insertFold };
  for (const [query, fragment] of [['표', '| 제목 1 | 제목 2 |'], ['fold', '\n내용\n']]) {
    const text = '앞\n\n/' + query + '\n\n뒤';
    const view = {
      state: stateAt(text, text.indexOf('\n\n뒤')),
      dispatch: tr => { view.state = view.state.update(tr).state; },
      dom: { querySelectorAll: () => [] }, focus() {},
    };
    runCommand(view, { ...slashTarget(view.state), blockCommands }, searchCommands(query)[0].action);
    const result = view.state.sliceDoc();
    assert.ok(result.includes(fragment) && !result.includes('/' + query));
    assert.ok(result.startsWith('앞\n\n') && result.endsWith('\n\n뒤'));
    assert.ok(undo(view));
    assert.equal(view.state.sliceDoc(), text);
  }
});
