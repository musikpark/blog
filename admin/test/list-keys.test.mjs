import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorState } from '@codemirror/state';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { history, redo, undo } from '@codemirror/commands';
import { postMarkdownLanguage } from '../src/post-markdown.mjs';
import { listKeymap, listNumbering } from '../src/list-keys.mjs';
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

function edit(text, event, insert, expectedCaret) {
  const from = text.indexOf('{'), to = text.indexOf('}') - 1;
  const doc = text.replace('{', '').replace('}', '');
  const view = {
    state: EditorState.create({ doc, selection: { anchor: from, head: to },
      extensions: [postMarkdownLanguage, history(), listNumbering] }),
    dispatch(tr) { view.state = tr.state; },
  };
  view.dispatch(view.state.update({ changes: { from, to, insert },
    selection: { anchor: from + insert.length }, userEvent: event }));
  const result = view.state.doc.toString();
  assert.equal(view.state.selection.main.head, expectedCaret ?? from + insert.length);
  assert(undo(view));
  assert.equal(view.state.doc.toString(), doc);
  assert(redo(view));
  assert.equal(view.state.doc.toString(), result);
  return result;
}

function deletion(text, event = 'delete.selection', insert = '') {
  return edit(text, event, insert);
}

test('deleting or cutting ordered items closes gaps in a single undo step', () => {
  assert.equal(deletion('1. A\n{2. B\n}3. C\n4. D'), '1. A\n2. C\n3. D');
  assert.equal(deletion('1. A{\n2. B}\n3. C', 'delete.line'), '1. A\n2. C');
  assert.equal(deletion('1. A\n   {1. X\n   }2. Y\n   3. Z\n2. B'), '1. A\n   1. Y\n   2. Z\n2. B');
  assert.equal(deletion('4) A\n{5) B\n6) C\n}7) D', 'delete.cut'), '4) A\n5) D');
  assert.equal(deletion('{5. A\n}6. B\n7. C'), '5. B\n6. C');
  assert.equal(deletion('1. A\n{2. B}\n3. C'), '1. A\n\n2. C');
  assert.equal(deletion('1. A\n{2. }B\n3. C', 'delete', '   '), '1. A\n   B\n2. C');
  assert.equal(deletion('1. A\n{2. }B\n3. C'), '1. A\nB\n2. C');
  assert.equal(deletion('1. A{\n}2. B\n3. C', 'delete.backward'), '1. A2. B\n2. C');
});

test('renumber only the affected list level, preserving line breaks and quote markers', () => {
  assert.equal(deletion('1. A\n   1. X\n{   2. Y\n}   3. Z\n2. B'), '1. A\n   1. X\n   2. Z\n2. B');
  assert.equal(deletion('1. A\n{2. B\n   1. child\n   2. child\n}3. C'), '1. A\n2. C');
  assert.equal(deletion('> 1. A\n{> 2. B\n}> 3. C'), '> 1. A\n> 2. C');
  assert.equal(deletion('8. A\n{9. B\n}10. C\n    continued\n    - child\n11. D'),
    '8. A\n9. C\n   continued\n   - child\n10. D');
  assert.equal(deletion('1. A\n{2. B\n}3. C\n\ntext\n\n5. D\n6. E'), '1. A\n2. C\n\ntext\n\n5. D\n6. E');
});

test('deleting text, code examples and unrelated lines leaves numbering alone', () => {
  for (const text of [
    '1. A\n2.{ }\n3. B', '10. A\n1{1}. B\n12. C', '1. A\n{ }2. B\n3. C',
    '1. A\n2. {B}\n3. C', '1. A\n{2. B\n}8. C\n9. D', '1. A\n{1. B\n}1. C',
    '~~~\n1. A\n{2. B\n}3. C\n~~~', '1. A\n2. B\n{3. C}', '1. A\n{   continued\n}2. B',
  ]) assert.equal(deletion(text), text.replace(/\{[^}]*\}/, ''));
});

function paste(text, insert, expectedCaret) {
  return edit(text, 'input.paste', insert, expectedCaret);
}

test('linewise paste retains the original start and renumbers only consecutive siblings', () => {
  assert.equal(paste('1. A\n2. B\n3. C\n{}4. D', '3. C\n'), '1. A\n2. B\n3. C\n4. C\n5. D');
  assert.equal(paste('{}1. A\n2. B\n3. C\n4. D', '3. C\n'), '1. C\n2. A\n3. B\n4. C\n5. D');
  assert.equal(paste('{}5) A\n6) B', '2) C\n3) D\n'), '5) C\n6) D\n7) A\n8) B');
  assert.equal(paste('1. A\n2. B{}', '\n1. A'), '1. A\n2. B\n3. A');
  assert.equal(paste('1. A\n{}\n2. B\n8. C', '7. X'), '1. A\n2. X\n3. B\n8. C');
  assert.equal(paste('{4. A\n}5. B', '7. X\n'), '4. X\n5. B');
  assert.equal(paste('1. A\n{2. B\n3. C\n}4. D', '8. X\n'), '1. A\n2. X\n3. D');
});

test('a selected line without a trailing newline remains a separate item at the next marker', () => {
  assert.equal(paste('{}1. A\n2. B', '3. C', 5), '1. C\n2. A\n3. B');
  assert.equal(paste('1. A\n{}2. B', '1. A', 10), '1. A\n2. A\n3. B');
  assert.equal(paste('~~~\n{}1. A\n~~~', '3. C'), '~~~\n3. C1. A\n~~~');
});

test('pasting into an empty numbered item uses the marker created by Enter', () => {
  assert.equal(paste('1. A\n2. {}\n3. B', '3. C', 9), '1. A\n2. C\n3. B');
  assert.equal(paste('~~~\n2. {}\n~~~', '3. C'), '~~~\n2. 3. C\n~~~');
  assert.equal(paste('1. A\n{}8. Z\n9. W', '4. X\n'), '1. A\n2. X\n8. Z\n9. W');
});

test('paste respects nesting, continuation indentation, quotes and caret movement', () => {
  assert.equal(paste('1. A\n   1. X\n{}   2. Y\n2. B', '   1. X\n'), '1. A\n   1. X\n   2. X\n   3. Y\n2. B');
  assert.equal(paste('> 1. A\n{}> 2. B', '> 3. X\n'), '> 1. A\n> 2. X\n> 3. B');
  assert.equal(paste('8. A\n{}9. B\n   more\n   - child', '4. X\n'), '8. A\n9. X\n10. B\n    more\n    - child');
  const expected = '9. A\n10. X\n    more\n    1. child\n11. B';
  assert.equal(paste('9. A\n{}10. B', '1. X\n   more\n   1. child\n', expected.indexOf('11. B')), expected);
});

test('paste leaves standalone lists, prose, other lists and fenced examples alone', () => {
  for (const [text, insert] of [
    ['{}', '5. A\n6. B'], ['text {}\n1. A', '3. X'], ['1. A\n{}2. B', 'plain text\n'],
    ['~~~\n1. A\n{}2. B\n~~~', '1. X\n'], ['1. A\n{}2. B', '3) X\n'],
    ['1. A\n\nparagraph\n\n{}', '6. X\n7. Y'], ['1. A\n1. {}B', 'hello'],
  ]) assert.equal(paste(text, insert), text.replace('{}', insert));
});

test('multi-line paste keeps adjacent rows separate with or without the last newline', () => {
  for (const ending of ['', '\n']) {
    const insert = '3. X\n4. Y' + ending;
    assert.equal(paste('1. A\n{}2. B\n3. C', insert, 15), '1. A\n2. X\n3. Y\n4. B\n5. C');
    assert.equal(paste('1. A\n2. {}\n3. C', insert, 14), '1. A\n2. X\n3. Y\n4. C');
    assert.equal(paste('1. A\n2. {}\n3. C', '3. X' + ending, 9), '1. A\n2. X\n3. C');
    assert.equal(paste('~~~\n{}2. B\n~~~', insert), '~~~\n' + insert + '2. B\n~~~');
  }
  const nested = '1. A\n2. X\n   - child\n3. B';
  assert.equal(paste('1. A\n{}2. B', '3. X\n   - child', nested.indexOf('3. B')), nested);
  assert.equal(paste('1. A\n2. {}\n3. B', '3. X\n   - child', nested.indexOf('3. B') - 1), nested);
});
