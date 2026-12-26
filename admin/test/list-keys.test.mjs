import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorState } from '@codemirror/state';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { listKeymap } from '../src/list-keys.mjs';
import { lintBody } from '../src/lib/post-lint.mjs';

// Mark the caret with ^ in both the input and the expected Markdown.
function run(text, key) {
  const view = {
    state: EditorState.create({
      doc: text.replace('^', ''), extensions: markdownLanguage,
      selection: { anchor: text.indexOf('^') },
    }),
    dispatch(spec) { this.state = this.state.update(spec).state; },
  };
  const shift = key === 'Shift-Tab';
  const entry = listKeymap.find(k => k.key === (shift ? 'Tab' : key));
  if (!entry[shift ? 'shift' : 'run'](view)) return false;
  const pos = view.state.selection.main.head;
  const doc = view.state.doc.toString();
  return doc.slice(0, pos) + '^' + doc.slice(pos);
}

test('line breaks align with list content and survive publication lint', () => {
  for (const [input, expected] of [
    ['- A^ B', '- A\n  ^B'],
    ['10. A^', '10. A\n    ^'],
    ['- A\n   - B^', '- A\n   - B\n     ^'],
    ['- [x] A^', '- [x] A\n  ^'],
    ['> - A^', '> - A\n>   ^'],
  ]) {
    const output = run(input, 'Shift-Enter');
    assert.equal(output, expected);
    const body = output.replace('^', 'C');
    assert.equal(lintBody(body, 'blog.mdx'), body);
  }
  assert.equal(run('- [x] A\n  B^', 'Enter'), '- [x] A\n  B\n- [ ] ^');
});

test('indent and lift keep continuations, children and numbered siblings intact', () => {
  const flat = '1. A\n2. B^\n   C\n   - D\n3. E';
  const nested = '1. A\n   1. B^\n      C\n      - D\n2. E';
  assert.equal(run(flat, 'Tab'), nested);
  assert.equal(run(nested, 'Shift-Tab'), flat);
  assert.equal(run('- A\n- ^', 'Tab'), '- A\n  - ^');
  assert.equal(run('1. A\n   1. B^\n   2. C\n2. D', 'Shift-Tab'), '1. A\n   1. C\n2. B^\n3. D');
});

test('move complete siblings with the caret across a digit boundary', () => {
  const a = '9. A\n   B^\n   - C\n\n10. D';
  const b = '9. D\n\n10. A\n    B^\n    - C';
  assert.equal(run(a, 'Ctrl-ArrowDown'), b);
  assert.equal(run(b, 'Ctrl-ArrowUp'), a);
  assert.equal(run('- A\n  - B^\n- C', 'Ctrl-ArrowDown'), '- A\n  - B^\n- C');
});

test('ordinary prose and fenced code keep their own shortcuts', () => {
  for (const key of ['Shift-Enter', 'Tab', 'Shift-Tab', 'Ctrl-ArrowUp', 'Ctrl-ArrowDown']) {
    assert.equal(run('A^', key), false);
    assert.equal(run('- A\n  ~~~\n  - B^\n  ~~~', key), false);
  }
});
