import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { postMarkdownLanguage } from '../src/post-markdown.mjs';
import { visibleMarkdown } from '../src/live-markdown.mjs';
import { imageField, liveImages, mediaFocus } from '../src/live-images.mjs';
import { cellPositions } from '../src/table-markdown.mjs';

function preview(doc, from = 0, to = doc.length) {
  const state = EditorState.create({ doc, extensions: postMarkdownLanguage });
  const render = visibleMarkdown(state, [{ from, to }]);
  function read(selection) {
    const decorations = render(selection);
    let result = '', pos = 0;
    for (const it = decorations.iter(); it.value; it.next()) {
      if (it.value.spec.class) continue;
      assert.ok(it.from >= pos, 'syntax replacements may not overlap');
      assert.equal(state.doc.lineAt(it.from).number, state.doc.lineAt(it.to).number);
      result += doc.slice(pos, it.from) + (it.value.spec.widget?.text ?? '');
      pos = it.to;
    }
    assert.equal(state.doc.toString(), doc);
    return result + doc.slice(pos);
  }
  return { read, render };
}

test('preview is local to the cursor, including Korean punctuation and nested styles', () => {
  const { read, render } = preview('본문 **(가)**와 *나* ~~(다)~~라 <mark>강조</mark> <kbd>Ctrl</kbd> ***끝***');
  assert.equal(read(), '본문 (가)와 나 (다)라 강조 Ctrl 끝');
  assert.equal(read(EditorSelection.single(6)), '본문 **(가)**와 나 (다)라 강조 Ctrl 끝');
  assert.equal(read(EditorSelection.single(6, 13)), '본문 **(가)**와 *나* (다)라 강조 Ctrl 끝');
  assert.equal(render(EditorSelection.single(0)), render(EditorSelection.single(1)));
});

test('show link labels and restore the entire destination when editing', () => {
  const raw = '[**외부**](https://example.org/a_(b) "제목") [[abc|내부]] [[#제목|이동]] [글](/posts/post/) [^1]';
  const { read } = preview(raw);
  assert.equal(read(), '외부↗ 내부 이동 글 [1]');
  assert.equal(read(EditorSelection.single(15)), '[외부](https://example.org/a_(b) "제목") 내부 이동 글 [1]');
  assert.equal(read(EditorSelection.single(0, raw.length)), raw);
  assert.equal(preview('[표시](https://musik.gallery/g/) [일반] [미완성](').read(), '표시 [일반] [미완성](');
});

test('block previews preserve source line boundaries and literal code', () => {
  const doc = '## 제목\n\n> [!note] 중요\n> **설명**\n\n- [x] 완료\n- 목록\n\n~~~js title="app.js"\n**그대로** <mark>예시</mark>\n~~~';
  const { read } = preview(doc);
  assert.equal(read(), '#제목\n\n중요\n설명\n\n☑ 완료\n• 목록\n\napp.js  ·  js\n**그대로** <mark>예시</mark>\n');
  assert.equal(read(EditorSelection.single(0, doc.length)), doc);
  assert.equal(preview('`**code**` <mark>unfinished').read(), '**code** <mark>unfinished');
  for (const source of ['##', '~~~', '~~~js\n**문자**', '<Unknown>text</Unknown>', '| a | b |\n| --- | --- |\n| **가** | 나 |']) {
    assert.equal(preview(source).read(), source);
  }
});

test('only visible blocks get decorations, even when selected elsewhere', () => {
  const doc = '**abc**\n\n*def*\n\n~~ghi~~';
  const { read } = preview(doc, 9, 14);
  assert.equal(read(), '**abc**\n\ndef\n\n~~ghi~~');
  assert.equal(read(EditorSelection.single(10)), doc);
});

test('media reconfiguration respects focus and never interprets dynamic MDX', () => {
  const doc = '<YouTube id="abcdefghijk" />\n\n<YouTube id={call()} />';
  let state = EditorState.create({ doc, extensions: liveImages });
  assert.equal(state.field(imageField).decorations.size, 1);
  state = state.update({ effects: mediaFocus(true) }).state;
  assert.equal(state.field(imageField).decorations.size, 0);
  state = state.update({ selection: { anchor: doc.length } }).state;
  assert.equal(state.field(imageField).decorations.size, 1);
  assert.equal(state.doc.toString(), doc);
});

test('switching to source locates table cells even after escaped separators', () => {
  assert.deepEqual(cellPositions('| 가\\|나 | 나 |'), [{ from: 2, text: '가\\|나' }, { from: 9, text: '나' }]);
  assert.deepEqual(cellPositions('  A | B '), [{ from: 2, text: 'A' }, { from: 6, text: 'B' }]);
});

test('the live editor keeps private text and reveals the markers at the cursor', () => {
  const raw = '첫 문장<private>개인용</private> 끝';
  const { read } = preview(raw);
  assert.equal(read(), '첫 문장개인용 끝');
  assert.equal(read(EditorSelection.single(14)), raw);
});

test('adjacent footnotes keep separate superscripts and reveal just the edited marker', () => {
  const raw = '본문[^1][^2][^ref].';
  const { read, render } = preview(raw);
  assert.equal(read(), '본문[1][2][ref].');
  assert.equal(read(EditorSelection.single(4)), '본문[^1][2][ref].');
  assert.equal(read(EditorSelection.single(8)), '본문[1][^2][ref].');
  const notes = [];
  for (const it = render().iter(); it.value; it.next()) {
    if (it.value.spec.class === 'md-note') notes.push(raw.slice(it.from, it.to));
  }
  assert.deepEqual(notes, ['[^1]', '[^2]', '[^ref]']);
  assert.equal(preview('가[^1]와[^2][링크](/about/)').read(), '가[1]와[2]링크');
  assert.equal(preview('[^1]: 첫 각주\n\n[^ref]: 비고').read(), '[^1]: 첫 각주\n\n[^ref]: 비고');
  assert.equal(preview('\x60[^1][^2]\x60 [^tip](/about/)').read(), '[^1][^2] ^tip');
});
