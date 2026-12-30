import assert from 'node:assert/strict';
import test from 'node:test';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { history, undo, redo } from '@codemirror/commands';
import { formatBody, formatShortcut, pasteBodyLink, pastedCellLink, insertFootnote } from '../src/inline-format.mjs';

function editor(doc, anchor, head = anchor) {
  const view = {
    state: EditorState.create({ doc, selection: { anchor, head }, extensions: [history(), markdownLanguage] }),
    dispatch: tr => { view.state = tr.state ?? view.state.update(tr).state; },
  };
  return view;
}

test('inline formatting preserves the selection, outer whitespace and Korean text', () => {
  for (const [name, result] of [
    ['bold', '**한글**'], ['strike', '~~한글~~'], ['italic', '*한글*'],
    ['mark', '<mark>한글</mark>'], ['kbd', '<kbd>한글</kbd>'],
  ]) {
    const view = editor('앞 한글 뒤', 5, 1);
    formatBody(view, name);
    assert.equal(view.state.doc.toString(), '앞 ' + result + ' 뒤');
    assert.equal(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to), '한글');
    formatBody(view, name);
    assert.equal(view.state.doc.toString(), '앞 한글 뒤');
    assert(undo(view));
    assert.equal(view.state.doc.toString(), '앞 ' + result + ' 뒤');
  }
});

test('caret enters empty markers and can leave them after typing', () => {
  const view = editor('', 0);
  formatBody(view, 'kbd');
  assert.equal(view.state.selection.main.head, 5);
  view.dispatch(view.state.replaceSelection('F1'));
  formatBody(view, 'kbd');
  assert.equal(view.state.doc.toString(), '<kbd>F1</kbd>');
  assert.equal(view.state.selection.main.head, 13);
  const nested = editor('**A**', 2, 3);
  formatBody(nested, 'italic');
  assert.equal(nested.state.doc.toString(), '***A***');
  formatBody(nested, 'italic');
  assert.equal(nested.state.doc.toString(), '**A**');
});

test('shortcut matching avoids browser commands, composition and AltGraph', () => {
  const event = { code: 'KeyF', ctrlKey: true, altKey: true, getModifierState: () => false };
  assert.equal(formatShortcut(event), 'footnote');
  assert.equal(formatShortcut({ ...event, code: 'KeyK' }), 'wiki');
  assert.equal(formatShortcut({ ...event, code: 'KeyK', altKey: false }), 'link');
  assert.equal(formatShortcut({ ...event, code: 'KeyB' }), 'kbd');
  const mark = { ...event, code: 'KeyM', altKey: false };
  assert.equal(formatShortcut(mark), 'mark');
  assert.equal(formatShortcut({ ...mark, altKey: true }), undefined);
  assert.equal(formatShortcut({ ...mark, isComposing: true }), undefined);
  assert.equal(formatShortcut({ ...event, code: 'KeyX', altKey: false, shiftKey: true }), 'strike');
  for (const extra of [{altKey: false}, {isComposing: true}, {shiftKey: true}, {getModifierState: () => true}]) {
    assert.equal(formatShortcut({ ...event, ...extra }), undefined);
  }
});

test('link targets are selected and footnotes use the first free number', () => {
  for (const [name, output, target] of [
    ['link', '[표시](https://)', 'https://'], ['wiki', '[[slug|표시]]', 'slug'],
  ]) {
    const view = editor('표시', 0, 2);
    formatBody(view, name);
    assert.equal(view.state.doc.toString(), output);
    const { from, to } = view.state.selection.main;
    assert.equal(view.state.sliceDoc(from,to), target);
  }
  const view = editor('글[^1]', 5);
  view.focus = () => {};
  formatBody(view, 'footnote');
  assert.equal(view.state.doc.toString(), '글[^1][^2]\n\n[^2]: 각주 내용');
  assert(undo(view));
  assert.equal(view.state.doc.toString(), '글[^1]');
});

test('paste a single web URL onto selected text without changing ordinary pastes', () => {
  const view = editor(' 링크 ', 0, 4);
  const paste = url => pasteBodyLink(view, { getData: () => url });
  for (const s of ['abc', 'https://', 'https://a.b test', 'javascript:void(0)', 'https://a.b\nhttps://b.c']) {
    assert.equal(paste(s), false);
  }
  assert(paste('https://example.org/a(b)?v=1'));
  assert.equal(view.state.doc.toString(), ' [링크](https://example.org/a%28b%29?v=1) ');
  assert(!paste('https://example.org'));
});

test('a single URL wraps a backwards selection and undo restores the original label', () => {
  const label = '선택한 문구';
  const body = '앞 ' + label + ' 뒤';
  const url = 'https://www.thunderbird.net/ko/mobile/';
  for (const type of ['text/plain', 'text/uri-list']) {
    const view = editor(body, 2 + label.length, 2);
    const clipboard = { getData: key => key === type ? url : '' };
    assert(pasteBodyLink(view, clipboard));
    assert.equal(view.state.doc.toString(), '앞 [' + label + '](' + url + ') 뒤');
    assert(undo(view));
    assert.equal(view.state.doc.toString(), body);
  }
});

test('automatic links respect existing Markdown and MDX in prose and table cells', () => {
  const url = 'https://example.org';
  const clip = { getData: () => url };
  for (const value of [
    '[글](old-url)', '[old-url](https://example.org)', '[[old-url|글]]',
    '[[old-url\\|글]]', '`old-url`', '<kbd title="old-url">키</kbd>', '[글](https://example.org/old-url)',
  ]) {
    const from = value.indexOf('old-url');
    const input = { value, selectionStart: from, selectionEnd: from + 7 };
    assert.equal(pastedCellLink(clip, input), undefined, value);
    const view = editor(value, from, from + 7);
    assert.equal(pasteBodyLink(view, clip), false, value);
    assert.equal(view.state.doc.toString(), value);
  }
  const text = { value: '일반 문구', selectionStart: 0, selectionEnd: 5 };
  assert.equal(pastedCellLink(clip, text), url);
  assert.equal(pastedCellLink({ ...clip, types: ['application/x-musik-table'] }, text), undefined);
});

test('redo selects the new footnote placeholder, including when launched from a table', () => {
  const source = '| H |\n| --- |\n| 글 |\n\n끝';
  for (const table of [true, false]) {
    const view = editor(source, 0, source.length);
    view.focus = () => {};
    const end = source.indexOf('\n\n');
    insertFootnote(view, table ? ref => ({
      from: 0, to: end, insert: source.slice(0, end).replace('글', '글' + ref),
    }) : undefined);
    const result = view.state.doc.toString();
    assert(undo(view));
    assert.equal(view.state.doc.toString(), source);
    assert(redo(view));
    const { from, to } = view.state.selection.main;
    assert.equal(view.state.sliceDoc(from, to), '각주 내용');
    view.dispatch(view.state.replaceSelection('풀이'));
    assert.equal(view.state.doc.toString(), result.replace('각주 내용', '풀이'));
  }
});

test('private toolbar wraps and unwraps prose and multiple blocks', () => {
  for (const body of ['메모', '첫 문단\n\n둘째 문단']) {
    const view = editor(body, 0, body.length);
    formatBody(view, 'private');
    const gap = body.includes('\n') ? '\n' : '';
    assert.equal(view.state.doc.toString(), '<private>' + gap + body + gap + '</private>');
    formatBody(view, 'private');
    assert.equal(view.state.doc.toString(), body);
  }
});

test('private markers must not be inserted as literal code examples', () => {
  const src = '~~~\nsecret\n~~~';
  const view = editor(src, 4, 10);
  assert.equal(formatBody(view, 'private'), false);
  assert.equal(view.state.doc.toString(), src);
  const block = editor(src, 0, src.length);
  formatBody(block, 'private');
  assert.equal(block.state.doc.toString(), '<private>\n' + src + '\n</private>');
});
