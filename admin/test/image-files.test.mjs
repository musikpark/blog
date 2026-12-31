import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = await mkdtemp(join(tmpdir(), 'musik-image-files-'));
after(() => rm(root, { recursive: true, force: true }));
const releases = process.env.MUSIK_RELEASES = join(root, 'releases');
const content = process.env.MUSIK_CONTENT_DIR = join(root, 'src/content');
const data = process.env.MUSIK_ADMIN_DATA = join(root, 'data');
const assets = join(root, 'src/assets/imgs');
const uploads = join(data, 'uploads');
const { manageImage, rebuildSite } = await import('../src/lib/publish.mjs');
const { activateImage, planImage } = await import('../src/lib/image-files.mjs');
const { openPost, openDraft, saveDraft } = await import('../src/lib/library.mjs');
const { changeImageLinks } = await import('../src/lib/image-links.mjs');
const post = join(content, 'post/first.mdx');
const second = join(content, 'post/second.mdx');
const header = '---\ntitle: First\ncategories: []\nupdDate: 2026-01-01T17:00:00\n';
const src = '<Img src="imgs/old.png" alt="old" />';
const coll = '<ImgCollage images={[{src: "imgs/old.png", alt: "custom"}, {src: "imgs/old.png", alt: "old"}]} />';
const source = header + 'image: old.png # cover\npersonal:\n  title: Private\n  image: old.png\n  body: |-\n    ' + coll + '\n---\n' + src;
const req = { scope: 'assets', action: 'rename', from: 'old.png', to: '새 이름.png' };
const owner = async () => ({ post: 'first', revision: (await openPost('first')).originalHash });
const review = async input => ({ ...input, token: (await manageImage(input)).token });
const read = path => readFile(path, 'utf8');

test('only literal image references and matching alt change', () => {
  const samples = ['`<Img src="imgs/old.png" />`', '~~~mdx\n' + src + '\n~~~', '<Img src="uploads/old.png" />',
    '<Img src="https://example.org/old.png" />', 'old.png', '<Img src="imgs/other.png" alt="old" />'];
  const body = [...samples, '<private>\n\n' + src + '\n\n</private>', coll, '<Img src={"old.png"} alt={"old"} />'].join('\n\n');
  const { body: next, count } = changeImageLinks(body, 'a.mdx', req);
  assert.equal(count, 4);
  assert.ok(next.startsWith(samples.join('\n\n')));
  assert.ok(next.includes('alt: "custom"'));
  assert.ok(next.includes('alt: "새 이름"'));
  assert.ok(next.includes('alt={"새 이름"}'));
  assert.equal(changeImageLinks('![old](../../assets/imgs/old.png)', 'a.md', req).body,
    '![새 이름](../../assets/imgs/%EC%83%88%20%EC%9D%B4%EB%A6%84.png)');
  assert.throws(() => changeImageLinks('<Img src={get("imgs/old.png")} />', 'a.mdx', req));
});

test('escaped Markdown destinations and similar filenames are handled separately', () => {
  const input = { ...req, from: 'old(1).png', to: 'new(2).png' };
  const md = '![photo](../../assets/imgs/old\\(1\\).png "caption")';
  const def = '[fig]: <imgs/old\\(1\\).png> "photo"';
  for (const path of ['demo.md', 'demo.mdx']) {
    assert.equal(changeImageLinks(md, path, { ...input, to: undefined }).count, 1);
    assert.equal(changeImageLinks(md, path, input).body, '![photo](../../assets/imgs/new%282%29.png "caption")');
    assert.equal(changeImageLinks(def, path, input).body, '[fig]: <imgs/new%282%29.png> "photo"');
  }
  const similar = '<Img src="imgs/old.png-2.png" />\n\n![other](imgs/old.png.jpg)';
  assert.deepEqual(changeImageLinks(similar, 'test.mdx', req), { body: similar, count: 0 });
  assert.throws(() => changeImageLinks('![x](imgs/old.png?size=4)', 'test.md', req), { status: 422 });
});

test('review, rollback, concurrent edits, deferred rebuild and shared file protection', async () => {
  for (const path of [assets, uploads, join(data,'trash'), join(root,'public'), join(content,'post'),
    join(content,'gallery'), join(content,'minor-gallery'), join(releases,'blue/private/posts/first')]) {
    await mkdir(path, { recursive: true });
  }
  for (const name of ['package.json','tsconfig.json','astro.config.mjs','astro.private.config.mjs']) await writeFile(join(root,name), '');
  await writeFile(join(releases,'blue/private/index.html'), 'current');
  await symlink('blue', join(releases,'html'), 'dir');
  await writeFile(join(assets, req.from), 'file');
  await writeFile(post, source);
  await writeFile(second, header + '---\n' + src);
  const args = { ...req, owner: await owner() };
  const del = { ...args, action: 'delete', to: undefined };
  await assert.rejects(manageImage(del), /다른 글/);
  await assert.rejects(manageImage({ ...args, from:'../old.png' }), { status: 400 });
  await assert.rejects(manageImage({ ...args, to:'next.jpg' }), { status: 400 });
  const component = join(root, 'src/ui.astro');
  await writeFile(component, '<img src="/src/assets/imgs/old.png" />');
  await assert.rejects(manageImage(args), /사이트 소스/);
  await writeFile(component, '<img src="/src/assets/imgs/fold.png" />');
  await writeFile(join(uploads, args.to), 'different');
  await assert.rejects(manageImage(args), { status: 409 });
  await rm(join(uploads, args.to));
  const draft = { id: randomUUID(), revision: '', title: 'Edit', original: 'first', slug: 'first',
    originalHash: args.owner.revision, body: src, categories: [], mcategories: [], image: 'old.png' };
  const saved = await saveDraft(draft);
  const trash = join(data,'trash',randomUUID()+'.mdx');
  await writeFile(trash, header + '---\n' + src);
  await writeFile(second, header + 'image: "' + req.to + '"\n---\nOther');
  await assert.rejects(manageImage(args), /이미 참조/);
  await writeFile(second, header + '---\n' + src);
  const info = await manageImage(args);
  assert.deepEqual(info.counts, { posts: 2, drafts: 1, trash: 1, references: 12 });
  const apply = { ...args, token: info.token };
  const plan = await planImage(apply);
  await writeFile(second, header + '---\nExternal edit');
  assert.throws(() => activateImage(plan), { status: 409 });
  await writeFile(second, header + '---\n' + src);
  assert.equal(await read(post), source);
  assert.equal(await read(join(assets,req.from)), 'file');
  assert.deepEqual(await readdir(assets), ['old.png']);
  async function build(dir) {
    assert.equal(await read(join(dir,'src/assets/imgs',req.to)), 'file');
    assert.ok((await read(join(dir,'src/content/post/first.mdx'))).includes(req.to));
    for (const edition of ['public','private']) {
      const path = join(dir,'dist',edition);
      await mkdir(join(path,'posts/first'),{recursive:true});
      await writeFile(join(path,'index.html'), '<meta name="musik-edition" content="'+edition+'">');
      await writeFile(join(path,'posts/first/index.html'), 'ok');
    }
  }
  const stale = await review(args);
  await saveDraft({ ...draft, revision: saved.revision, body: src + '\n\nChanged' });
  await assert.rejects(manageImage(stale), { status: 409 });
  assert.equal(await read(post), source);
  await manageImage(await review(args));
  assert.deepEqual((await readdir(releases)).sort(), ['blue', 'html']);
  assert.equal(await readlink(join(releases,'html')), 'blue');
  assert.equal(await read(join(assets,req.to)), 'file');
  assert.deepEqual(await readdir(assets), [req.to]);
  const original = await openPost('first');
  assert.equal(original.meta.image, req.to);
  assert.equal(original.meta.personal.image, req.to);
  assert.ok(original.meta.personal.body.includes('alt: "custom"'));
  assert.ok(original.body.includes('alt="새 이름"'));
  assert.equal(original.meta.updDate, '2026-01-01T17:00:00');
  assert.ok((await read(second)).includes(req.to));
  assert.ok((await read(trash)).includes(req.to));
  assert.equal(openDraft(draft.id).originalHash, original.originalHash);
  assert.ok(openDraft(draft.id).body.includes('Changed'));
  await rebuildSite(build);
  assert.equal(await readlink(join(releases,'html')), 'green');
  const deletion = { ...del, from: req.to, owner: { draft: draft.id, revision: openDraft(draft.id).revision } };
  await rm(second);
  await assert.rejects(manageImage(deletion), /휴지통/);
  await rm(trash);
  const checked = await review(deletion);
  await writeFile(second, header + 'image: "' + req.to + '"\n---\nOther');
  await assert.rejects(manageImage(checked), /다른 글/);
  await rm(second);
  const before = await read(post);
  await manageImage(await review(deletion));
  assert.equal(await read(post), before);
  assert.deepEqual(await readdir(assets), []);
  assert.equal(await readlink(join(releases,'html')), 'green');
});

test('temporary uploads stay distinct and require no rebuild', async () => {
  await writeFile(join(uploads,'solo.png'), 'private');
  await writeFile(join(assets,'solo.png'), 'asset');
  const draft = { id: randomUUID(), revision:'', title:'Solo', original:'', slug:'solo', categories:[], mcategories:[],
    body:'<Img src="uploads/solo.png" alt="solo" />', image:'uploads/solo.png' };
  const saved = await saveDraft(draft);
  const input = { scope:'uploads', from:'solo.png', to:'renamed.png', owner:{ draft:draft.id, revision:saved.revision } };
  await manageImage(await review(input));
  assert.equal(await read(join(assets,'solo.png')), 'asset');
  assert.equal(await read(join(uploads,'renamed.png')), 'private');
  const next = openDraft(draft.id);
  assert.equal(next.meta.image, 'uploads/renamed.png');
  assert.ok(next.body.includes('alt="renamed"'));
  const del = { scope:'assets', from:'solo.png', action:'unused' };
  const checked = await review(del);
  await writeFile(join(assets,'solo.png'), 'replaced');
  await assert.rejects(manageImage(checked), {status:409});
  await manageImage(await review(del));
});
