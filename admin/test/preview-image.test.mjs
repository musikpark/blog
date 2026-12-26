import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('preview image validators follow same-size replacements and never revive deleted files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'musik-preview-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  process.env.MUSIK_ADMIN_DATA = root;
  process.env.MUSIK_CONTENT_DIR = join(root, 'src/content');
  const { GET } = await import('../src/pages/api/preview-image.ts');
  const name = '그림 1.png';
  const url = new URL('http://localhost/api/preview-image/');
  const get = tag => GET({ url, request: new Request(url, { headers: tag ? { 'If-None-Match': tag } : {} }) });
  for (const [dir, prefix] of [['uploads', 'uploads/'], ['src/assets/imgs', 'imgs/']]) {
    await mkdir(join(root, dir), { recursive: true });
    const path = join(root, dir, name);
    url.searchParams.set('src', prefix + name);
    await writeFile(path, 'first');
    const original = await get();
    const tag = original.headers.get('etag');
    assert.ok(tag);
    assert.equal(await original.text(), 'first');
    const hit = await get('"stale", ' + tag);
    assert.equal(hit.status, 304);
    assert.equal(hit.body, null);
    assert.equal(hit.headers.get('etag'), tag);
    await writeFile(path + '.tmp', 'other');
    await rename(path + '.tmp', path);
    const next = await get(tag);
    assert.equal(next.status, 200);
    assert.notEqual(next.headers.get('etag'), tag);
    assert.equal(await next.text(), 'other');
    await rm(path);
    assert.equal((await get(tag)).status, 404);
  }
});
