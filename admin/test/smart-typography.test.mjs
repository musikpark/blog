import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { history, undo, redo } from '@codemirror/commands';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { smartTypography } from '../src/smart-typography.mjs';

function editor(doc = '', pos = doc.length) {
  let enabled = true;
  let state = EditorState.create({ doc, selection: { anchor: pos },
    extensions: [markdownLanguage, history(), smartTypography(() => enabled)] });
  const view = {
    get state() { return state; },
    get text() { return state.doc.toString(); },
    dispatch(tr) { state = Array.isArray(tr) ? tr.at(-1).state : tr.state; },
    enable(value) { enabled = value; },
    type(input, event = 'input.type') {
      for (const ch of input) {
        const {from,to} = state.selection.main;
        const insert = () => state.update(state.replaceSelection(ch), {userEvent:event});
        if (!state.facet(EditorView.inputHandler).some(h => h(view,from,to,ch,insert))) {
          view.dispatch(insert());
        }
      }
      return view.text;
    },
  };
  return view;
}

test('smart punctuation and quotes in Korean and English prose', () => {
  assert.equal(editor().type(`'' "" '안녕' "반가워요" don't 그는"안녕"이라고 말했다`),
    '‘’ “” ‘안녕’ “반가워요” don’t 그는“안녕”이라고 말했다');
  assert.equal(editor().type('가--나 ... <- -> <-> <= >= /='), '가—나 … ← → ↔ ≤ ≥ ≠');
  for (const [raw, expected] of [['--','—'],['>=','≥'],['<-','←'],['->','→'],['<=','≤']]) {
    assert.equal(editor().type(raw),expected);
  }
});

test('plus-minus and approximation in prose, code and undo history', () => {
  assert.equal(editor().type('10+-2, π~=3.14'), '10±2, π≈3.14');
  assert.equal(editor().type('`+- ~=`'), '`+- ~=`');
  for (const [raw, expected] of [['+-', '±'], ['~=', '≈']]) {
    const view = editor();
    assert.equal(view.type(raw), expected);
    assert(undo(view));
    assert.equal(view.text, raw);
  }
});

test('fractions expand again in dates and longer numbers', () => {
  assert.equal(editor().type('1/2컵 2/3 3/4 1/5 5/6 1/7 7/8 1/9 1/10'), '½컵 ⅔ ¾ ⅕ ⅚ ⅐ ⅞ ⅑ ⅒');
  for (const raw of ['1/20','1/2/2026','12/3','2026/1/2','1/32','1/100','2026.1/2']) {
    assert.equal(editor().type(raw),raw);
  }
  assert.equal(editor('½').type('0'),'½0');
});

test('preserves Markdown, raw links, code and MDX attributes during typing', () => {
  for (const raw of ['---', '| --- | --- |', '`"a" 1/2 ... -- -> <=`', '```js\n"..." -> <=\n```',
    '    const s = "..."', '[예](https://a.test/a--b/1/2 "title")', 'https://x.test/a--b/1/2',
    '<Img\n  src="a--b.png"\n  caption="..."\n/>', '<ImgCollage\n images={[\n  { src: "a--b", alt: "..." },\n ]}\n/>',
    '<kbd>--</kbd>', '<!-- ... -->', '\\--', '<YouTube src="https://youtu.be/a--b" />']) {
    assert.equal(editor().type(raw),raw);
  }
  assert.equal(editor('`code` ').type('...'),'`code` …');
  assert.equal(editor('앞뒤',1).type('...'),'앞…뒤');
});

test('undo only the correction, redo it, or disable the feature', () => {
  const v=editor();
  assert.equal(v.type('본문...'),'본문…');
  assert(undo(v));assert.equal(v.text,'본문...');
  assert(redo(v));assert.equal(v.text,'본문…');
  v.enable(false);assert.equal(v.type(' -- -> 1/2...'),'본문… -- -> 1/2...');
  assert.equal(editor().type('...','input.type.compose'),'...');
  assert.equal(editor().type('--','input.paste'),'--');
});

