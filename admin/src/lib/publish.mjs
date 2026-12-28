import { execFile } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import {
  lstatSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync, linkSync, symlinkSync,
} from 'node:fs';
import { chmod, cp, mkdir, readdir, readlink, rm, writeFile, stat, readFile } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { lintBody } from './post-lint.mjs';
import { contentRoot, imagesRoot, releasesRoot } from '../../paths.mjs';
import { archivePost, checkRemoval, changeTrash, draftPath, DraftError, openDraft, originals, postVersion, serializePost, splitDocument } from './library.mjs';
import { copyUploads, publishImages } from './images.mjs';
import { cleanCopiedUploads } from './cleanup.mjs';
import { coverName } from '../../../src/lib/post-thumbnail.mjs';
import { activateRename, planRename, stageRename, verifyRenameOutput } from './slug-rename.mjs';
import { unusedOriginals } from './asset-scan.mjs';

const root = resolve(contentRoot, '../..');
const work = join(root, 'build');
const buildInputs = ['src', 'public', 'package.json', 'tsconfig.json', 'astro.config.mjs'];
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Keep reusable image and font caches. Clear interrupted builds on the next run.
async function clearSnapshot() {
  for (const name of [...buildInputs, 'dist', '.astro', 'node_modules/.astro/data-store.json']) {
    await rm(join(work, name), { recursive: true, force: true });
  }
}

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

async function postSlugs(dir) {
  const posts = await readdir(join(dir, 'posts'), { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return new Set(posts.filter(e => e.isDirectory()).map(e => e.name));
}

export async function liveSlugs() {
  if (!releasesRoot) return null;
  const dir = join(releasesRoot, 'html');
  await stat(join(dir, 'index.html'));
  return postSlugs(dir);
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
  const source = draft.original && info?.isFile() ? readFileSync(path, 'utf8') : null;
  const meta = source && splitDocument(source, true).meta;
  if (draft.original ? !meta || postVersion(source, meta) !== draft.originalHash : info) {
    throw new DraftError('게시글 원본이 변경됐습니다. 목록에서 다시 열어 확인하세요.', 409);
  }
  return meta?.memo;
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
      fail(new DraftError('빌드에 실패했습니다. MDX 문법과 첨부 파일을 확인하세요.\n' + message, 422));
    });
  });
}

function switchSite(slot) {
  const next = join(releasesRoot, randomUUID());
  symlinkSync(slot, next);
  try {
    renameSync(next, join(releasesRoot, 'html'));
  } catch (error) {
    rmSync(next, { force: true });
    throw error;
  }
}

// Only the final replacements run synchronously, so no other editor save can
// interleave the revision check, source update and atomic nginx root switch.
function activate(draft, path, source, slot) {
  checkedDraft(draft.id, draft.revision);
  const memo = verifySource(draft, path);
  if (draft.original && (memo || '') !== (draft.meta.memo || '')) {
    throw new DraftError('빌드 중 메모가 변경됐습니다. 다시 발행하세요.', 409);
  }
  const temp = path + '.' + randomUUID();
  const previous = temp + '.previous';
  const draftFile = draftPath(draft.id);
  const retired = draftFile + '.published';
  let replaced = false;
  let moved = false;
  try {
    writeFileSync(temp, source, { flag: 'wx', mode: 0o600, flush: true });
    if (draft.original) linkSync(path, previous);
    renameSync(draftFile, retired);
    moved = true;
    if (draft.original) renameSync(temp, path);
    else linkSync(temp, path);
    replaced = true;
    switchSite(slot);
  } catch (error) {
    if (moved) renameSync(retired, draftFile);
    if (replaced) {
      if (draft.original) renameSync(previous, path);
      else rmSync(path);
    }
    throw error;
  } finally {
    try { rmSync(temp, { force: true }); } catch (error) { console.error(error); }
  }
  for (const item of [retired, previous]) {
    try { rmSync(item, { force: true }); } catch (error) { console.error(error); }
  }
}

export function publish(id, revision, build = buildSite, { wasLive, keepUpdatedDate = false } = {}) {
  return release({ id, revision, wasLive, keepUpdatedDate }, build);
}

// A visibility change rebuilds from the saved original without rewriting it or touching drafts.
export function setPublished(slug, originalHash, visible, build = buildSite) {
  return release({ slug, original: slug, originalHash, wasLive: !visible, visible }, build);
}

export async function postTrash(input, build = buildSite) {
  if (!releasesRoot) throw new DraftError('서버에서만 게시글을 삭제하거나 복원할 수 있습니다.', 403);
  if (input.action === 'removePost') {
    await release({ ...input, original: input.slug, visible: false }, build);
    return;
  }
  if (running) throw new DraftError('빌드 중입니다. 잠시 후 다시 시도하세요.', 409);
  running = true;
  try {
    const slug = input.id.split('.')[1];
    if ((await liveSlugs()).has(slug)) throw new DraftError('같은 주소에 발행된 글이 있습니다.', 409);
    await changeTrash(input);
  } finally { running = false; }
}

export function rebuildSite(build = buildSite) {
  return release({ rebuild: true }, build);
}

export async function renameSlug(input, build = buildSite) {
  if (!releasesRoot) throw new DraftError('서버에서만 주소를 변경할 수 있습니다.', 403);
  if (input.token) return release({ rebuild: true, rename: input }, build);
  if (running) throw new DraftError('블로그를 빌드 중입니다. 잠시 후 다시 시도하세요.', 409);
  return (await planRename(input, await liveSlugs())).summary;
}

let running = false;
export const isPublishing = () => running;
async function release(request, build) {
  if (!releasesRoot) throw new DraftError('서버에서만 발행할 수 있습니다.', 403);
  if (running) throw new DraftError('블로그를 빌드 중입니다. 잠시 후 다시 시도하세요.', 409);
  running = true;
  let stagedBuild = false;
  try {
    const draft = request.id ? checkedDraft(request.id, request.revision) : null;
    const { slug, original } = draft ?? request;
    const active = await readlink(join(releasesRoot, 'html'));
    if (!['blue', 'green'].includes(active)) throw new Error('Unexpected release root');
    const slot = active === 'blue' ? 'green' : 'blue';
    const live = await liveSlugs();
    const posts = await originals();
    const known = new Map(posts.map(post => [post.slug, post.path]));
    if (known.size !== posts.length) throw new DraftError('슬러그가 같은 게시글 원본이 있습니다.', 409);
    for (const name of live) {
      if (!known.has(name)) throw new DraftError('발행된 글의 원본이 없습니다. ' + name, 409);
    }

    const removing = request.action === 'removePost';
    const plan = request.rename && await planRename(request.rename, live);
    // A full rebuild uses exactly the live set, even when it is empty.
    let path;
    if (!request.rebuild) {
      if (!slugPattern.test(slug)) throw new DraftError('슬러그를 확인하세요.');
      if (request.wasLive !== undefined && request.wasLive !== live.has(slug)) {
        throw new DraftError('발행 상태가 변경됐습니다. 목록에서 다시 열어 확인하세요.', 409);
      }
      if (original ? !known.has(slug) : known.has(slug) || live.has(slug)) {
        throw new DraftError('원본 또는 슬러그가 변경됐습니다.', 409);
      }
      path = known.get(slug) ?? join(contentRoot, 'post', slug + '.mdx');
      if (removing) {
        const version = await checkRemoval(request, path);
        if (!live.has(slug)) return archivePost(request, path, version, () => {});
      }
      const memo = removing ? undefined : verifySource(draft ?? request, path);
      if (draft?.original) {
        if (memo) draft.meta.memo = memo;
        else delete draft.meta.memo;
      }
      if (request.visible === false) live.delete(slug);
      else live.add(slug);
    }
    await mkdir(join(work, 'node_modules'), { recursive: true });
    await clearSnapshot();
    stagedBuild = true;
    for (const name of buildInputs) {
      await cp(join(root, name), join(work, name), {
        recursive: true, filter: file => file !== join(contentRoot, 'post'),
      });
    }
    const staged = file => join(work, relative(root, file));
    await mkdir(staged(join(contentRoot, 'post')), { recursive: true });
    const snapshot = new Map();
    for (const post of posts) {
      if (!live.has(post.slug) || post.slug === draft?.slug) continue;
      const bytes = await readFile(post.path);
      snapshot.set(post.path, createHash('sha256').update(bytes).digest('hex'));
      await writeFile(staged(post.path), bytes);
    }
    let source, uploads;
    if (draft) {
      const coverUpload = draft.meta.image?.startsWith('uploads/') ? draft.meta.image.slice(8) : undefined;
      const prepared = await publishImages(draft.body, staged(imagesRoot), coverUpload);
      uploads = prepared.uploads;
      if (coverUpload) draft.meta.image = coverUpload;
      const name = coverName(draft.meta.image ?? '');
      if (name && !lstatSync(join(staged(imagesRoot), name), { throwIfNoEntry: false })?.isFile()) {
        throw new DraftError('섬네일 파일을 찾을 수 없습니다. ' + name);
      }
      // The collection expects unquoted wall-clock timestamps in Japan time.
      // Edits inherit the original timestamps when the draft is created.
      if (!original || !request.keepUpdatedDate) {
        draft.meta[original ? 'updDate' : 'pubDate'] = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 19);
      }
      source = serializePost(draft.meta, lintBody(prepared.body, path));
      await writeFile(staged(path), source);
    }
    if (plan) await stageRename(plan, staged, live);
    await build(work);
    const output = join(work, 'dist');
    if (plan) verifyRenameOutput(plan, output);
    const generated = await postSlugs(output);
    if (generated.size !== live.size || [...generated].some(name => !live.has(name))) {
      throw new DraftError('빌드된 글 목록이 요청한 발행 상태와 달라 배포를 중지했습니다.', 422);
    }
    for (const name of ['index.html', ...[...live].map(s => 'posts/' + s + '/index.html')]) {
      const file = await stat(join(output, name));
      if (!file.isFile() || !file.size) throw new DraftError('빌드 결과에 페이지가 없습니다. ' + name, 422);
    }

    const skip = await unusedOriginals(output, staged(imagesRoot));
    const standby = join(releasesRoot, slot);
    if (active !== await readlink(join(releasesRoot, 'html'))) throw new DraftError('배포 상태가 변경됐습니다.', 409);
    await rm(standby, { recursive: true, force: true });
    await cp(output, standby, { recursive: true, filter: file => !skip.has(file) });
    await prepareRelease(standby);
    for (const [file, hash] of snapshot) {
      const bytes = await readFile(file).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!bytes || createHash('sha256').update(bytes).digest('hex') !== hash) {
        throw new DraftError('빌드 중 다른 게시글이 변경됐습니다. 다시 발행하세요.', 409);
      }
    }
    if (draft) {
      checkedDraft(draft.id, draft.revision);
      verifySource(draft, path);
      await copyUploads(uploads.keys(), imagesRoot, staged(imagesRoot));
    }
    if (active !== await readlink(join(releasesRoot, 'html'))) throw new DraftError('배포 상태가 변경됐습니다.', 409);
    if (plan) {
      // Include drafts saved during the build in the final conflict check.
      await planRename(request.rename, await liveSlugs());
      if (active !== readlinkSync(join(releasesRoot, 'html'))) throw new DraftError('배포 상태가 변경됐습니다.', 409);
      activateRename(plan, () => switchSite(slot));
    } else if (removing) {
      const version = await checkRemoval(request, path);
      if (active !== readlinkSync(join(releasesRoot, 'html'))) throw new DraftError('배포 상태가 변경됐습니다.', 409);
      archivePost(request, path, version, () => switchSite(slot));
    } else if (draft) {
      activate(draft, path, source, slot);
      cleanCopiedUploads(uploads, imagesRoot);
    } else {
      if (!request.rebuild) verifySource(request, path);
      switchSite(slot);
    }
    return request.rebuild ? { postCount: live.size } : { slug };
  } finally {
    if (stagedBuild) await clearSnapshot().catch(error => console.error('Build cleanup failed:', error));
    running = false;
  }
}
