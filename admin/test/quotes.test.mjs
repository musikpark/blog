import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse } from 'yaml';
import { createQuoteData } from '../../src/lib/quotes.mjs';

test('quote edits retain other YAML fields and never expose private data', async t => {
  const root = await mkdtemp(join(tmpdir(), 'musik-quotes-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  process.env.MUSIK_CONTENT_DIR = root;
  const { listQuotes, changeQuote, changeSchema } = await import('../src/lib/quotes.mjs');
  await mkdir(join(root, 'quotes'));
  const path = join(root, 'quotes', 'quotes.yaml');
  const read = () => readFile(path, 'utf8');
  await writeFile(path, '# Instructions\n\n- original: Old\n  custom: keep\n  translations: { fr: bonjour }\n');
  const run = (change, revision = listQuotes().revision) => changeQuote(changeSchema.parse({ revision, ...change }));
  const quote = { original: 'Word: #1\nSecond line', notes: 'private note', tags: ['funny', 'r18'],
    translations: { ko: 'Korean', ja: 'Japanese', en: 'English' }, source: { type: 'book', title: 'Book' } };
  const first = listQuotes();
  run({ action: 'save', index: 0, quote });
  const edited = await read();
  assert.match(edited, /# Instructions/);
  assert.equal(parse(edited)[0].custom, 'keep');
  assert.equal(parse(edited)[0].translations.fr, 'bonjour');
  assert.equal(listQuotes().entries[0].original, quote.original);
  assert.deepEqual(createQuoteData(edited).quotes, [{ text: 'Korean', source: { title: '『Book』' } }]);
  const add = { action: 'save', index: null, quote };
  assert.throws(() => run(add), { status: 409 });
  assert.throws(() => run({ action: 'delete', index: 0 }, first.revision), { status: 409 });
  assert.throws(() => run({ ...add, quote: { original: '   ' } }));
  assert.throws(() => run({ ...add, quote: { original: 'url', source: { url: 'javascript:void(0)' } } }));
  assert.throws(() => run({ ...add, quote: { original: 'tags', tags: ['bad tag'] } }));
  assert.equal(await read(), edited);
  run({ ...add, quote: { original: 'secret', private: true } });
  assert.equal(listQuotes().entries.length, 2);
  assert.equal(createQuoteData(await read()).quotes.length, 1);
  run({ action: 'delete', index: 0 });
  assert.deepEqual(createQuoteData(await read()).quotes, []);
  run({ action: 'delete', index: 0 });
  assert.deepEqual(listQuotes().entries, []);
  assert.match(await read(), /# Instructions/);
  run({ ...add, quote: { original: 'first again' } });
  assert.deepEqual(createQuoteData(await read()).quotes, [{ text: 'first again' }]);
});

test('private quotes affect only the personal widget and its cache key', () => {
  const shared = '- original: Shared\n';
  const source = shared + [
    '- original: Secret', '  private: true', '  translations: { ko: 개인용, ja: other }',
    '  notes: editor-only', '  tags: [hidden]', '  speaker: Writer',
    '  source: { title: Diary, url: https://my.musik.gallery/ }',
  ].join('\n');
  const pub = createQuoteData(source);
  assert.deepEqual(pub, createQuoteData(shared));
  assert.deepEqual(pub.quotes, [{ text: 'Shared' }]);
  const personal = createQuoteData(source, { includePrivate: true });
  assert.notEqual(personal.version, pub.version);
  assert.deepEqual(JSON.parse(personal.json), [{ text: 'Shared' }, {
    text: '개인용', speaker: 'Writer', source: { title: 'Diary', url: 'https://my.musik.gallery/' },
  }]);
  assert.equal(createQuoteData(shared, { includePrivate: true }).version, pub.version);
});
