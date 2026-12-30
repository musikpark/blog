import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState, EditorSelection } from '@codemirror/state';
import { history, undo } from '@codemirror/commands';
import { postMarkdownLanguage } from '../src/post-markdown.mjs';
import { applyRuby, rubyTarget } from '../src/ruby-editor.mjs';
import { rubySource, rubyParts } from '../src/ruby.mjs';
import { selectRubyEdge, visibleMarkdown } from '../src/live-markdown.mjs';
import { searchCommands } from '../src/slash-commands.mjs';
import { renderPreview } from '../src/lib/preview.mjs';
import { lintBody } from '../src/lib/post-lint.mjs';
import { documentHeadings } from '../src/outline.mjs';

function editor(doc, anchor, head = anchor) {
  const view = {
    state: EditorState.create({ doc, selection: { anchor, head }, extensions: [postMarkdownLanguage, history()] }),
    dispatch(tr) { view.state = tr.state ?? view.state.update(tr).state; },
  };
  return view;
}

const raw = '<ruby>漢字<rt>かんじ</rt></ruby>';
test('ruby wraps a selection, edits in place and unwraps with undo', () => {
  const view = editor('이 漢字 예시', 1, 5);
  const target = rubyTarget(view.state);
  assert.equal(target.base, '漢字');
  applyRuby(view, target, target.base, 'かんじ');
  assert.equal(view.state.doc.toString(), '이 ' + raw + ' 예시');
  const edit = rubyTarget(view.state, { from: 14, to: 14 });
  assert.equal(edit.reading, 'かんじ');
  applyRuby(view, edit, edit.base, '한자');
  assert.equal(view.state.doc.toString(), '이 <ruby>漢字<rt>한자</rt></ruby> 예시');
  applyRuby(view, rubyTarget(view.state, { from: 14, to: 14 }), '漢字', '');
  assert.equal(view.state.doc.toString(), '이 漢字 예시');
  assert.ok(undo(view));
  assert.match(view.state.doc.toString(), /<rt>한자<\/rt>/);
  assert.equal(rubyTarget(editor('a\nb', 0, 3).state), undefined);
  assert.equal(rubyTarget(editor('\x60code\x60', 2).state), undefined);
  for (const name of ['루비', '후리가나', 'ruby']) assert.equal(searchCommands(name)[0].action, 'insert-ruby');
});

test('ruby edges accept new annotations and deletion selects only the adjacent ruby', () => {
  const doc = raw + raw;
  const pos = raw.length;
  for (const backward of [true, false]) {
    const view = editor(doc, pos);
    const target = rubyTarget(view.state);
    assert.deepEqual(target, { from: pos, to: pos, base: '', reading: '' });
    const render = visibleMarkdown(view.state, [{ from: 0, to: doc.length }]);
    assert.ok(selectRubyEdge(view, render(view.state.selection), backward));
    const { from, to } = view.state.selection.main;
    assert.equal(from, backward ? 0 : pos);
    assert.equal(to, from + pos);
    assert.equal(rubyTarget(view.state).base, '漢字');
    assert.equal(selectRubyEdge(view, render(view.state.selection), backward), false);
  }
  assert.equal(rubyTarget(editor('**漢字**', 0, 6).state), undefined);
  assert.equal(rubyTarget(editor('**漢字**', 2, 4).state).base, '漢字');
  assert.equal(rubyTarget(editor('[漢字](url)', 0, 3).state), undefined);
});

test('live ruby is local to the caret and leaves code examples literal', () => {
  const { state } = editor(raw + raw + ' \x60' + raw + '\x60', 0);
  const render = visibleMarkdown(state, [{ from: 0, to: state.doc.length }]);
  const count = pos => {
    let n = 0;
    for (const it = render(EditorSelection.single(pos)).iter(); it.value; it.next()) {
      if (it.value.spec.widget?.raw === raw) n++;
    }
    return n;
  };
  assert.equal(count(0), 2);
  assert.equal(count(8), 1);
  assert.equal(count(raw.length), 2);
  assert.equal(count(state.doc.length), 2);
});

test('ruby survives MDX, preview, table cells and heading navigation', async () => {
  const text = '## ' + raw + '\n\n| 항목 | 표기 |\n| --- | --- |\n| 예시 | ' + raw + ' |';
  const body = lintBody(text, 'example.mdx');
  const { sections, headings } = await renderPreview(body);
  assert.equal(sections[0].html.split(raw).length - 1, 2);
  assert.equal(documentHeadings(editor(body, 0).state)[0].slug, headings[0].slug);
  const base = 'A&B|字', reading = '<b>{*}</b>';
  const safe = rubySource(base, reading);
  assert.deepEqual(rubyParts(safe), { base, reading });
  assert.doesNotMatch(safe, /<b>|\||\{/);
  assert.doesNotMatch((await renderPreview(safe)).sections[0].html, /<b>/);
});
