import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteBracketPair, insertBracket } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { foldable } from '@codemirror/language';
import { postMarkdownLanguage } from '../src/post-markdown.mjs';
import { documentHeadings, moveSection } from '../src/outline.mjs';
import { completeJapanesePair, noteAt, wrap, writingTools } from '../src/writing-tools.mjs';
import { articleLinks } from '../src/lib/article-links.mjs';
import { renderPreview } from '../src/lib/preview.mjs';

const state = doc => EditorState.create({ doc, extensions: [postMarkdownLanguage, writingTools(() => true)] });

test('headings, duplicate fragments and nested list boundaries follow Markdown', () => {
  const doc = '## 제목\n\n- 항목\n  - 하위\n\n### 소제목\n\n~~~md\n## example\n~~~\n\n## 제목\n\n끝';
  const s = state(doc);
  assert.deepEqual(documentHeadings(s).map(h => h.slug), ['제목', '소제목', '제목-1']);
  assert.equal(foldable(s, 0, 5).to, doc.lastIndexOf('## 제목') - 2);
  const row = s.doc.line(3);
  assert.equal(foldable(s, row.from, row.to).to, s.doc.line(4).to);
});

test('ordinary prose has no fold marker but structured blocks still fold', () => {
  const prose = state('첫 줄\n**둘째** 줄\n셋째 줄\n\n<mark>새 문단</mark>\n다음 줄');
  for (let i = 1; i <= prose.doc.lines; i++) {
    const line = prose.doc.line(i);
    assert.equal(foldable(prose, line.from, line.to), null);
  }
  for (const doc of ['## 제목\n\n본문\n다음 줄', '- 항목\n  - 하위', '> 인용\n> 내용',
    '> [!note] 참고\n> 설명', '~~~js\nx = 1\n~~~', '| a | b |\n| --- | --- |\n| c | d |',
    '<Img\n  src="imgs/photo.avif"\n/>', '<ImgCollage\n  images={[{src:"imgs/a.png"}]}\n/>',
    '<YouTube\n  id="abcdefghijk"\n/>']) {
    const s = state(doc);
    const end = s.doc.line(1).to;
    assert.deepEqual(foldable(s, 0, end), { from: end, to: doc.length }, doc);
  }
});

test('moving sections preserves descendants and refuses to split a Fold', () => {
  const view = { state: state('## A\n\n### child\n\ntext\n\n## B\n\nend'), focus() {},
    dispatch(spec) { this.state = this.state.update(spec).state; } };
  moveSection(view, documentHeadings(view.state), 0, 2, true);
  assert.match(view.state.doc.toString(), /^## B\n\nend\n\n## A\n\n### child\n\ntext/);
  moveSection(view, documentHeadings(view.state), 0, 1, true);
  assert.equal(view.state.doc.toString(), '## A\n\n### child\n\ntext\n\n## B\n\nend');
  const doc = '<Fold>\n\n## A\n\ntext\n\n</Fold>\n\n## B\n\nend';
  view.state = state(doc);
  moveSection(view, documentHeadings(view.state), 0, 1, true);
  assert.equal(view.state.doc.toString(), doc);
});

test('footnote navigation ignores code, supports multiple references and multiline definitions', () => {
  const doc = '`[^1]` and [^1]\n\nmore[^1]\n\n[^1]: note\n    continued\n\n[^other]: extra';
  const s = state(doc);
  assert.equal(noteAt(s, 2), undefined);
  const note = noteAt(s, doc.indexOf('more') + 5);
  assert.equal(note.refs.length, 2);
  assert.equal(note.preview, 'note\ncontinued');
  assert.equal(noteAt(s, note.definition).isDefinition, true);
  assert.equal(noteAt(s, doc.indexOf('[^other]')).refs.length, 0);
});

test('Japanese IME commits pair like direct typing and backspace removes both characters', () => {
  for (const [open, close] of ['「」', '『』', '【】', '（）', '［］', '｛｝', '〈〉', '《》', '〔〕', '〖〗']) {
    const before = state('');
    const direct = insertBracket(before, open).state;
    const typed = before.update(before.replaceSelection(open)).state;
    const paired = typed.update(completeJapanesePair(before, typed, open)).state;
    assert.equal(paired.doc.toString(), open + close);
    assert.equal(paired.selection.main.head, 1);
    assert.ok(paired.doc.eq(direct.doc) && paired.selection.eq(direct.selection));
    assert.equal(wrap('本文', open, false), open + '本文' + close);
    let deleted;
    assert.ok(deleteBracketPair({ state: paired, dispatch: tr => { deleted = tr.state; } }));
    assert.equal(deleted.doc.length, 0);
    const closed = paired.update(paired.replaceSelection(close)).state;
    const skipped = closed.update(completeJapanesePair(paired, closed, close)).state;
    assert.equal(skipped.doc.toString(), open + close);
    assert.equal(skipped.selection.main.head, 2);
  }
});

test('IME pairing restores the selected text and leaves ordinary or already paired commits alone', () => {
  const before = state('a本文b').update({ selection: { anchor: 1, head: 3 } }).state;
  const typed = before.update(before.replaceSelection('【')).state;
  const paired = typed.update(completeJapanesePair(before, typed, '【')).state;
  assert.equal(paired.doc.toString(), 'a【本文】b');
  assert.equal(paired.sliceDoc(2, 4), '本文');
  assert.equal(paired.selection.main.from, 2);
  assert.equal(paired.selection.main.to, 4);
  for (const input of ['', 'かっこ', '【】', '（例）', '한', '」', '(']) {
    const committed = before.update(before.replaceSelection(input)).state;
    assert.equal(completeJapanesePair(before, committed, input), undefined);
  }
  assert.equal(completeJapanesePair(before, paired, '【'), undefined);
  assert.equal(completeJapanesePair(before, typed.update({ selection: { anchor: 0 } }).state, '【'), undefined);
});

test('wrap uses smart quotes only when enabled', () => {
  assert.equal(wrap('글', '"', true), '“글”');
  assert.equal(wrap('글', '"', false), '"글"');
  assert.equal(wrap('글', '[', true), '[글]');
  assert.equal(wrap('글', 'a', true), undefined);
});

test('preview safely renders nested folds and links to headings', async () => {
  const body = '<Fold title="&lt;script&gt;" open>\n\n## 첫 제목\n\n<Fold>\n\n**내용** [[#첫 제목|여기]] [[post#두 번째|다음]]\n\n</Fold>\n\n</Fold>';
  const { sections } = await renderPreview(body);
  const html = decodeURIComponent(sections[0].html);
  assert.match(html, /<details class="post-fold" open><summary>&#x3C;script>|<details class="post-fold" open><summary>&lt;script/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<details class="post-fold"><summary>자세히 보기/);
  assert.match(html, /<strong>내용<\/strong>/);
  assert.match(html, /href="#첫-제목"/);
  assert.match(html, /href="\/posts\/post\/#두-번째"/);
});

test('backlinks only include other posts linked from article content', () => {
  const html = '<a href="/posts/menu/">x</a><div class="post-content"><h2 id="one">Hello <em>world</em></h2>' +
    '<a href="/posts/b/#x">b</a><a href="https://musik.gallery/posts/b/">b</a><a href="#one">self</a>' +
    '<a href="https://example.org/posts/c/">external</a><code><a href="/posts/d/">code</a></code></div>';
  const { headings, links } = articleLinks(html, 'a');
  assert.deepEqual(headings, [{ title: 'Hello world', slug: 'one' }]);
  assert.deepEqual([...links], ['b']);
});


test('local anchors follow rendered heading markup and retain literal underscores', async () => {
  const body = '## hello_world_data\n\n#### **Important** _word_\n\n## `a_b_c`\n\n## A &amp; B\n\n## [[post|제목]]';
  const headings = documentHeadings(state(body));
  assert.deepEqual(headings.map(h => h.skipped), [false, true, false, false, false]);
  const { sections } = await renderPreview(body);
  assert.deepEqual(headings.map(h => h.slug), Array.from(sections[0].html.matchAll(/<h[2-4] id="([^"]+)"/g), m => m[1]));
});

test('compact Fold content renders Markdown and preserves fenced examples', async () => {
  const body = '<Fold title="더 보기">\n**내용**\n</Fold>';
  const { sections } = await renderPreview(body + '\n\n~~~md\n' + body + '\n~~~');
  assert.match(sections[0].html, /<strong>내용<\/strong>/);
  assert.equal(sections[0].html.match(/<details class="post-fold"/g)?.length, 1);
});
