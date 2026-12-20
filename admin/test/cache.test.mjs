import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import sharp from 'sharp';
import { imageCache } from '../src/lib/image-cache.mjs';

const root = await mkdtemp(join(tmpdir(), 'musik-cache-'));
test.after(() => rm(root, { recursive: true, force: true }));
process.env.MUSIK_CONTENT_DIR = root;

test('cache shares work, limits concurrency to two and releases failed jobs', async () => {
  const get = imageCache();
  let active = 0, peak = 0, runs = 0;
  async function load() {
    peak = Math.max(peak, ++active);
    runs++;
    await setImmediate();
    active--;
    return 'value';
  }
  await Promise.all(Array.from({length: 50}, (_, i) => get(i % 10, load)));
  assert.equal(runs, 10);
  assert.equal(peak, 2);
  await assert.rejects(get('bad', async () => { throw new Error('fail'); }), /fail/);
  assert.equal(await get('bad', load), 'value');
});

test('cache evicts the least recently used entries by byte and count limits', async () => {
  for (const get of [imageCache(6, 10), imageCache(100, 2)]) {
    const load = () => Buffer.alloc(3);
    const a = await get('a', load);
    const b = await get('b', load);
    assert.equal(await get('a', load), a);
    await get('c', load);
    assert.notEqual(await get('b', load), b);
  }
  const get = imageCache(1);
  assert.equal(await get('x', () => 'abc'), 'abc');
  assert.equal(await get('x', () => 'd'), 'd');
});

test('a thumbnail hit requires the same file version and cannot survive replacement or deletion', async () => {
  const { thumbnail } = await import('../src/lib/images.mjs');
  const image = async background => sharp({ create: { width: 20, height: 20, channels: 3, background } }).png().toBuffer();
  const path = join(root, 'test.png');
  await writeFile(path, await image('red'));
  const get = () => thumbnail('test.png', true, root);
  const [first, again] = await Promise.all([get(), get()]);
  assert.equal(first, again);
  await writeFile(path + '.tmp', await image('blue'));
  await rename(path + '.tmp', path);
  assert.notDeepEqual(await get(), first);
  await rm(path);
  assert.equal(await get(), null);
});

test('manual shares sanitized output and notices edits and deletion', async () => {
  const { manualSections } = await import('../src/lib/manual.mjs');
  const path = join(root, 'admin-manual.md');
  await writeFile(path, '## Hello\n\nText <img src="x" />');
  const [a, b] = await Promise.all([manualSections(), manualSections()]);
  assert.equal(a, b);
  assert.equal(a[0].title, 'Hello');
  assert.doesNotMatch(a[0].html, /<img/);
  await writeFile(path, '## Other\n\nNew');
  assert.equal((await manualSections())[0].title, 'Other');
  await rm(path);
  await assert.rejects(manualSections(), { code: 'ENOENT' });
});
