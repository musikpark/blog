import { execFile } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import {
  lstatSync, readFileSync, renameSync, rmSync, writeFileSync, linkSync, symlinkSync,
} from 'node:fs';
import { chmod, cp, mkdir, readdir, readlink, rm, writeFile, stat } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { stringify } from 'yaml';
import { contentRoot, imagesRoot, releasesRoot } from '../../paths.mjs';
import { draftPath, DraftError, openDraft, originals } from './library.mjs';
import { publishImages } from './images.mjs';

const root = resolve(contentRoot, '../..');
const work = join(root, 'build');
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Public originals can be private on disk. Only the release copy is readable by nginx.
async function prepareRelease(dir) {
  await chmod(dir, 0o755);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await prepareRelease(path);
    else if (entry.isFile()) await chmod(path, 0o644);
    else throw new DraftError('빌드 결과에 지원하지 않는 파일이 있습니다. ' + entry.name);
  }
}

export async function liveSlugs() {
  if (!releasesRoot) return null;
  const posts = await readdir(join(releasesRoot, 'html/posts'), { withFileTypes: true });
  return new Set(posts.filter(e => e.isDirectory()).map(e => e.name));
}

function checkedDraft(id, revision) {
  const draft = openDraft(id);
  if (draft.revision !== revision) throw new DraftError('초안이 변경됐습니다. 다시 열어 확인하세요.', 409);
  const { meta, slug, original, body } = draft;
  if (!meta.title?.trim()) throw new DraftError('제목을 입력하세요.');
  if (!slugPattern.test(slug) || slug.length > 200) throw new DraftError('슬러그를 영문 소문자, 숫자와 하이픈으로 입력하세요.');
  if (original && original !== slug) throw new DraftError('기존 글의 슬러그를 유지해 주세요. 원래 주소는 ' + original + '입니다.');
  if (!meta.categories?.length) throw new DraftError('일반 갤러리를 하나 이상 선택하세요.');
  if (!body.trim()) throw new DraftError('본문을 입력하세요.');
  return draft;
}

function verifySource(draft, path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  const hash = info?.isFile() && createHash('sha256').update(readFileSync(path)).digest('hex');
  if (draft.original ? hash !== draft.originalHash : info) {
    throw new DraftError('게시글 원본이 변경됐습니다. 초안을 보관했으니 원본을 다시 확인하세요.', 409);
  }
}

export function buildSite(cwd) {
  return new Promise((done, fail) => {
    execFile(process.execPath, [join(root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
      cwd, timeout: 180000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024,
      env: {
        PATH: process.env.PATH, HOME: cwd, ASTRO_TELEMETRY_DISABLED: '1',
        MUSIK_PUBLISH_BUILD: '1', NODE_ENV: 'production', NO_COLOR: '1',
      },
    }, (error, stdout, stderr) => {
      if (!error) return done();
      const lines = stripVTControlCharacters(stderr || stdout).replaceAll(cwd + '/', '').trim();
      console.error('Publication build failed:', lines.slice(-3000));
      const message = error.killed ? '빌드 시간 제한을 초과했습니다.' :
        lines.split('\n').filter(line => !/^\s*at /.test(line)).slice(0, 5).join('\n').slice(0, 500);
      fail(new DraftError('발행하지 못했습니다. MDX 문법과 첨부 파일을 확인하세요.\n' + message, 422));
    });
  });
}

// Only the final replacements run synchronously, so no other editor save can
// interleave the revision check, source update and atomic nginx root switch.
function activate(draft, path, source, slot) {
  checkedDraft(draft.id, draft.revision);
  verifySource(draft, path);
  const temp = path + '.' + randomUUID();
  const previous = temp + '.previous';
  const next = join(releasesRoot, randomUUID());
  const draftFile = draftPath(draft.id);
  const retired = draftFile + '.published';
  let replaced = false;
  let moved = false;
  try {
    writeFileSync(temp, source, { flag: 'wx', mode: 0o600, flush: true });
    symlinkSync(slot, next);
    if (draft.original) linkSync(path, previous);
    renameSync(draftFile, retired);
    moved = true;
    if (draft.original) renameSync(temp, path);
    else linkSync(temp, path);
    replaced = true;
    renameSync(next, join(releasesRoot, 'html'));
  } catch (error) {
    if (moved) renameSync(retired, draftFile);
    if (replaced) {
      if (draft.original) renameSync(previous, path);
      else rmSync(path);
    }
    throw error;
  } finally {
    for (const item of [temp, next]) {
      try { rmSync(item, { force: true }); } catch (error) { console.error(error); }
    }
  }
  for (const item of [retired, previous]) {
    try { rmSync(item, { force: true }); } catch (error) { console.error(error); }
  }
}

let running = false;
export async function publish(id, revision, build = buildSite) {
  if (!releasesRoot) throw new DraftError('서버에서만 발행할 수 있습니다.', 403);
  if (running) throw new DraftError('다른 글을 발행 중입니다. 잠시 후 다시 시도하세요.', 409);
  running = true;
  try {
    const draft = checkedDraft(id, revision);
    const { slug, original, meta } = draft;
    const active = await readlink(join(releasesRoot, 'html'));
    if (!['blue', 'green'].includes(active)) throw new Error('Unexpected release root');
    const slot = active === 'blue' ? 'green' : 'blue';
    const live = await liveSlugs();
    const posts = await originals();
    const target = posts.find(p => p.slug === slug);
    if (original ? !target : target || live.has(slug)) throw new DraftError('원본 또는 슬러그가 변경됐습니다.', 409);
    const path = target?.path ?? join(contentRoot, 'post', slug + '.mdx');
    verifySource(draft, path);
    const known = new Set(posts.map(post => post.slug));
    for (const name of live) {
      if (!known.has(name)) throw new DraftError('발행된 글의 원본이 없습니다. ' + name, 409);
    }

    // Build a clean source snapshot. Keep the expensive font and image caches.
    await mkdir(join(work, 'node_modules'), { recursive: true });
    for (const name of ['src', 'public', 'dist', '.astro']) {
      await rm(join(work, name), { force: true, recursive: true });
    }
    await rm(join(work, 'node_modules/.astro/data-store.json'), { force: true });
    for (const name of ['src', 'public', 'package.json', 'tsconfig.json', 'astro.config.mjs']) {
      await cp(join(root, name), join(work, name), {
        recursive: true, filter: file => file !== join(contentRoot, 'post'),
      });
    }
    const staged = file => join(work, relative(root, file));
    await mkdir(staged(join(contentRoot, 'post')), { recursive: true });
    for (const post of posts) {
      if (post.slug !== slug && live.has(post.slug)) await cp(post.path, staged(post.path));
    }
    const body = await publishImages(draft.body, staged(imagesRoot));
    // The collection expects unquoted wall-clock timestamps in Japan time.
    const now = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 19);
    if (original) meta.updDate = now;
    else meta.pubDate = now;
    const source = '---\n' + stringify(meta, { lineWidth: 0 }) + '---\n' + body;
    await writeFile(staged(path), source);
    await build(work);
    const output = join(work, 'dist');
    for (const name of ['index.html', ...[...live, slug].map(s => 'posts/' + s + '/index.html')]) {
      const file = await stat(join(output, name));
      if (!file.isFile() || !file.size) throw new DraftError('빌드 결과에 페이지가 없습니다. ' + name, 422);
    }

    const standby = join(releasesRoot, slot);
    if (active !== await readlink(join(releasesRoot, 'html'))) throw new DraftError('배포 상태가 변경됐습니다.', 409);
    await rm(standby, { recursive: true, force: true });
    await cp(output, standby, { recursive: true });
    await prepareRelease(standby);
    if (active !== await readlink(join(releasesRoot, 'html'))) throw new DraftError('배포 상태가 변경됐습니다.', 409);
    checkedDraft(id, revision);
    verifySource(draft, path);
    await publishImages(draft.body);
    activate(draft, path, source, slot);
    return { slug };
  } finally {
    running = false;
  }
}
