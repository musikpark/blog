import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EditorState } from '@codemirror/state';
import { history, undo } from '@codemirror/commands';
import { postMarkdownLanguage } from '../src/post-markdown.mjs';
import { cleanUrl, dateText, extraTarget } from '../src/editor-inserts.mjs';
import { moveBlock } from '../src/move-block.mjs';
import { previewHeading, positionKey } from '../src/editor-position.mjs';

function at(doc, anchor = doc.length) {
  return EditorState.create({ doc, selection: { anchor }, extensions: [postMarkdownLanguage, history()] });
}

test('clock uses local date and URL cleaning preserves meaningful parameters and signatures', () => {
  const date = new Date(2026, 1, 7, 5, 8);
  assert.equal(dateText('date', date), '2026-02-07');
  assert.equal(dateText('time', date), '05:08');
  const url = 'https://e.co/?v=a%2fb&UTM_medium=foo&v=a+b&gclid=abc#x';
  assert.equal(cleanUrl(url), 'https://e.co/?v=a%2fb&v=a+b#x');
  for (const param of ['Signature', 'X-Amz-Credential', 'token', 'expires']) {
    const signed = url.replace('?', '?' + param + '=ok&');
    assert.equal(cleanUrl(signed), signed);
  }
  assert.equal(cleanUrl('https://e.co/?utm_source=hi#ok'), 'https://e.co/#ok');
  assert.equal(cleanUrl(url + ' text'), url + ' text');
});

test('autocomplete skips examples, closing fences and definitions', () => {
  const languages = () => [{title: 'javascript', hint: 'JavaScript · js'}];
  assert.equal(extraTarget(at('```js'), languages).items[0].title, 'javascript');
  assert.equal(extraTarget(at('~~~\njs\n~~~'), languages), undefined);
  const doc = '~~~\n[^fake]: text\n~~~\n\n[^ok]: Sample text\n\n';
  assert.deepEqual(extraTarget(at(doc + '[^')).items.map(i => i.insert), ['[^ok]']);
  assert.equal(extraTarget(at(doc + '[^sam')).items.length, 1);
  assert.equal(extraTarget(at(doc + '~~~\n[^')), undefined);
  assert.equal(extraTarget(at(doc + '[^ok]: more', doc.length + 4)), undefined);
});

test('Alt movements preserve complete blocks, whitespace, selection and undo', () => {
  for (const block of ['~~~js title="example"\nconst a = 2;\n~~~', '<Img\n  src="imgs/x.avif"\n/>',
    '<YouTube id="123456789ab" />', '<Fold title="example">\n\nbody\n\n</Fold>',
    '<ImgCollage images={[{ src: "imgs/x.avif" }]} />']) {
    const doc = block + '\n\none\ntwo';
    const view = { state: at(doc, 3), dispatch: tr => { view.state = view.state.update(tr).state; } };
    assert.ok(moveBlock(view, 1));
    assert.equal(view.state.sliceDoc(), 'one\ntwo\n\n' + block);
    assert.equal(view.state.selection.main.head, 12);
    assert.ok(undo(view));
    assert.equal(view.state.sliceDoc(), doc);
    assert.ok(moveBlock(view, 1));
    assert.ok(moveBlock(view, -1));
    assert.equal(view.state.sliceDoc(), doc);
  }
  assert.equal(moveBlock({ state: at('one\ntwo') }, -1), false);
  assert.equal(moveBlock({ state: at('before\n\n~~~\ntext') }, -1), true);
  assert.equal(moveBlock({ state: at('<Fold>\n\ntext\n\n</Fold>', 10) }, -1), false);
});

test('preview resolves duplicate headings and drafts use distinct position keys', () => {
  assert.equal(previewHeading(at('## Test\n\na\n\n## Test\n\nb')).slug, 'test-1');
  assert.equal(positionKey({dataset:{id:'x', original:'a', revision:'v'}}), 'draft=x');
  assert.equal(positionKey({dataset:{original:'a'}}), 'post=a');
  assert.equal(positionKey({dataset:{id:'x'}}), null);
});

// Keep preflight independent of the private content tree and deployed releases.
const root = await mkdtemp(join(tmpdir(), 'musik-preflight-'));
test.after(() => rm(root, { recursive: true, force: true }));
const content = process.env.MUSIK_CONTENT_DIR = join(root, 'src/content');
const live = process.env.MUSIK_RELEASES = join(root, 'releases');
process.env.MUSIK_ADMIN_DATA = join(root, 'data');
for (const dir of ['post', 'gallery', 'minor-gallery']) await mkdir(join(content, dir), { recursive: true });
await writeFile(join(content, 'gallery/dev.yaml'), 'title: 개발');
await writeFile(join(content, 'post/other.mdx'), '---\ntitle: Other\n---\n## Target');
await mkdir(join(live, 'html/private/posts/other'), { recursive: true });
await writeFile(join(live, 'html/private/index.html'), '');
await writeFile(join(live, 'html/private/posts/other/index.html'), '<div class="post-content"><h2 id="personal">Private</h2></div>');
await mkdir(join(live, 'html/public/posts/other'), { recursive: true });
await writeFile(join(live, 'html/public/index.html'), '');
await writeFile(join(live, 'html/public/posts/other/index.html'), '<div class="post-content"><h2 id="target">Target</h2></div>');
const { preflight } = await import('../src/lib/preflight.mjs');
const inspect = (body, categories = ['dev']) => preflight({
  title: 'Test', slug: 'example-test', categories, mcategories: [], body,
});

test('preflight distinguishes valid links, missing headings and unavailable categories', async () => {
  assert.deepEqual(await inspect('## Here\n\n[local](#here) [remote](/posts/other/#target) [gallery](/g/dev/)'), []);
  const result = await inspect('[local](#absent)\n\n[remote](/posts/other/#absent)', ['absent']);
  assert.deepEqual(result.filter(i => i.blocking).map(i => i.target), ['categories']);
  assert.deepEqual(result.filter(i => !i.blocking).map(i => i.target), [1, 3]);
});

test('preflight checks local references, ignores code and permits unreferenced notes', async () => {
  const notes = await inspect('## Heading\n\n[local](#heading) [^ok]\n\n[^ok]: source\n\n[^extra]: source\n\n~~~\nTODO [^fake]\n~~~');
  assert.deepEqual(notes, []);
  const found = await inspect('## A\n\n## A\n\nTODO [^bad] [[missing-placeholder-1234]]\n\n<Img src="imgs/never-exists-example-xyz.avif" />');
  for (const fragment of ['반복', '작성 중', '각주', '내부 링크', '대체 텍스트', '이미지를']) {
    assert.ok(found.some(i => i.message.includes(fragment)), fragment);
  }
  assert.ok(found.some(i => i.blocking && i.target === 7));
  assert.ok((await inspect('text\n\n<mark>')).some(i => i.blocking && typeof i.target === 'number'));
});
