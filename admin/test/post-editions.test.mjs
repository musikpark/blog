import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editionSource, selectPost } from '../../src/lib/post-editions.mjs';
import { serializePost, splitDocument } from '../src/lib/library.mjs';

const meta = {
  title: 'Public', description: 'Shared with readers', categories: ['dev'], image: 'cover.png',
  pubDate: '2026-12-29T18:00:00', private: true,
  personal: { title: 'Personal', description: 'A diary', body: '# Only me\n\n---\n\n<Img src="imgs/private.png" />' },
};
const source = serializePost(meta, 'Public text\n');

test('public MDX contains no alternate content and personal MDX does not inherit the cover', () => {
  const text = editionSource(source, false);
  assert.doesNotMatch(text, /personal|Only me|private\.png|diary/i);
  const original = splitDocument(text);
  assert.equal(original.meta.image, 'cover.png');
  assert.equal(original.body, 'Public text\n');
  const own = splitDocument(editionSource(source, true));
  assert.equal(own.meta.private, true);
  assert.equal(own.meta.title, 'Personal');
  assert.equal(own.meta.description, 'A diary');
  assert.equal(own.meta.image, undefined);
  assert.equal(own.body, meta.personal.body);
  assert.deepEqual(own.meta.categories, ['dev']);
  assert.equal(own.meta.pubDate, meta.pubDate);
});

test('alternate fields cannot override visibility, dates, gallery membership or slug', () => {
  const personal = { ...meta.personal, private: false, slug: 'other', categories: [], pubDate: 'invalid' };
  const { data } = selectPost({ data: { ...meta, personal } }, true);
  assert.equal(data.private, true);
  assert.equal(data.slug, undefined);
  assert.equal(data.pubDate, meta.pubDate);
  assert.deepEqual(data.categories, ['dev']);
  assert.equal(data.personal, undefined);
  assert.equal(editionSource('---\ntitle: A\n---\nSame', true), '---\ntitle: A\n---\nSame');
});
