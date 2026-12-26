import test from 'node:test';
import assert from 'node:assert/strict';
import { indexLinks, searchLinks, wikiTarget, wikiLink } from '../src/wiki-completion.mjs';
import { EditorState } from '@codemirror/state';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { wikiInBody, formatBody } from '../src/inline-format.mjs';
import { renderPreview } from '../src/lib/preview.mjs';

test('match article titles and slugs with exact and prefix priority', () => {
  const posts = indexLinks([
    { slug: 'this', title: '현재 글' }, { slug: 'a-test', title: '첫 글' },
    { slug: 'test-post', title: '한글 제목' }, { slug: 'test', title: '테스트' },
  ], 'this');
  assert.deepEqual(searchLinks(posts, 'TeSt').map(p => p.slug), ['test', 'test-post', 'a-test']);
  assert.equal(searchLinks(posts, '한글제')[0].slug, 'test-post');
  assert.equal(searchLinks(posts, 'test post')[0].slug, 'test-post');
  assert.equal(searchLinks(posts, '').length, 3);
  assert.equal(searchLinks(posts, '현재').length, 0);
  assert.equal(searchLinks(indexLinks(Array(1000).fill(posts[0])), '글').length, 8);
});

test('wiki target preserves aliases, existing brackets and surrounding sentences', () => {
  const sample = '앞 [[slug|보이는 이름]] 뒷글';
  const match = wikiTarget(sample, 4, 8);
  const post = { slug: 'other', title: '새 글' };
  assert.equal(sample.slice(0, match.from) + wikiLink(post, match.alias) + sample.slice(match.to),
    '앞 [[other|보이는 이름]] 뒷글');
  assert.equal(wikiTarget('[[slug\\|별명]]', 2, 6).alias, '별명');
  assert.equal(wikiTarget('[[검색 그리고', 4, 4).to, 4);
  assert.equal(wikiTarget('[[slug|입력 중', 2, 6), undefined);
  assert.equal(wikiTarget('[[검색]]', 4, 4).to, 6);
  for (const s of ['[[검색]]','[[slug|이름','\\[[escaped','[[a\nb','[[a]b']) {
    assert.equal(wikiTarget(s, s.length, s.length), undefined);
  }
});

test('links render in prose and tables, with plain text fallback for markup titles', async () => {
  const post = { slug: 'alpha', title: '첫 글' };
  const text = wikiLink(post);
  assert.equal(text, '[[alpha|첫 글]]');
  assert.equal(wikiLink({ ...post, title: '<Img />' }), '[[alpha]]');
  const body = text + '\n\n| 참조 |\n| --- |\n| ' + text.replace('|', '\\|') + ' |';
  assert.equal((await renderPreview(body)).sections[0].html.match(/href="\/posts\/alpha\/">첫 글/g)?.length, 2);
});

test('completion and shortcuts preserve neighbouring columns in Markdown source mode', async () => {
  const doc = '| 이름 | 값 |\n| --- | --- |\n| 표시 | 오른쪽 |';
  const anchor = doc.indexOf('표시');
  const view = {
    state: EditorState.create({ doc, extensions: markdownLanguage, selection: { anchor, head: anchor + 2 } }),
    dispatch(spec) { this.state = this.state.update(spec).state; },
  };
  formatBody(view, 'wiki');
  const raw = view.state.doc.toString();
  assert.equal(raw, doc.replace('표시', '[[slug\\|표시]]'));
  const bounds = wikiTarget(raw, anchor + 2, anchor + 6);
  const link = wikiLink({ slug: 'one', title: '제목' }, bounds.alias);
  const updated = raw.slice(0, bounds.from) + wikiInBody(view.state, bounds.from, link) + raw.slice(bounds.to);
  assert.equal(updated, doc.replace('표시', '[[one\\|표시]]'));
  const { sections } = await renderPreview(updated);
  assert.match(sections[0].html, /href="\/posts\/one\/">표시<\/a><\/td>\s*<td>오른쪽<\/td>/);
  assert.equal(wikiTarget('[[검색| 다음 |', 4, 4, true).to, 4);
  assert.equal(wikiTarget('[[검색|다음|', 4, 4, true).to, 4);
  assert.equal(wikiTarget('[[검색| 이름', 4, 4), undefined);
  assert.equal(wikiInBody(EditorState.create({ doc: '본문', extensions: markdownLanguage }), 0, link), link);
});
