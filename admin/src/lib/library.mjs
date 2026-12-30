import { privateSections } from '../../../src/lib/inline-private.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { isMap, isScalar, parse, parseDocument, stringify } from 'yaml';
import { isDeepStrictEqual } from 'node:util';
import { coverName } from '../../../src/lib/post-thumbnail.mjs';
import { orderedCategories } from '../post-categories.mjs';
import { uploadName } from '../image-options.mjs';
import { contentRoot, draftsRoot, trashRoot } from '../../paths.mjs';

export class DraftError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const folder = join(contentRoot, 'post');

export function postSlug(path) {
  return relative(folder, path).split(sep).join('/').replace(/\.mdx?$/, '');
}

export function postPath(slug, extension) {
  return join(folder, slug + extension);
}

// A delete scans several folders asynchronously. Detect moves and autosaves
// during that scan, and invalidate in-flight gallery checks after a delete.
let documentVersion = 0;
let titleVersion = 0;
let postVersionNumber = 0;
export const postListVersion = () => postVersionNumber;
export const draftTitleVersion = () => titleVersion;
let galleryVersion = 0;
export const documentRevision = () => documentVersion;
export const galleryChanged = () => { galleryVersion++; postVersionNumber++; };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hash = text => createHash('sha256').update(text).digest('hex');

export function renamedDocuments() {
  postVersionNumber++;
  documentVersion++;
  titleVersion++;
  galleryVersion++;
}

export function frontmatter(text) {
  const match = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)^---[ \t]*\r?$(?:\n)?/m.exec(text);
  if (!match || match.index !== 0) throw new Error('문서 앞부분의 YAML을 확인하세요.');
  return match;
}

// Treat MDX as text. Never import, compile or execute a draft in this process.
export function splitDocument(text, metadataOnly = false) {
  const match = frontmatter(text);
  const meta = parse(match[2], { maxAliasCount: 0 });
  return { meta, body: metadataOnly ? '' : text.slice(match[0].length).replace(/\r\n/g, '\n') };
}

async function files(dir, pattern) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter(entry => entry.isFile() && pattern.test(entry.name))
    .map(entry => join(entry.parentPath, entry.name));
}

export async function galleryFiles(group, base = contentRoot) {
  const root = join(base, group);
  const paths = await files(root, /\.ya?ml$/);
  return paths.map(path => ({
    path, id: relative(root, path).split(sep).join('/').replace(/\.ya?ml$/, ''),
  }));
}

export async function galleries(group) {
  const choices = await Promise.all((await galleryFiles(group)).map(async ({ id, path }) => {
    const { title, private: hidden } = parse(await readFile(path, 'utf8'));
    return { id, title, private: hidden === true };
  }));
  return choices.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
}

export async function originals() {
  const entries = await readdir(folder, { withFileTypes: true });
  return entries.filter(e => e.isFile() && /^[^_].*\.mdx?$/.test(e.name))
    .map(e => ({ path: join(folder, e.name), slug: e.name.replace(/\.mdx?$/, '') }));
}

// Only the memo's YAML span is mutable here. Keep all other bytes (including
// comments, date spelling, BOM and body line endings) in the content revision.
function memoSpan(source) {
  const [, opening, yaml] = frontmatter(source);
  const doc = parseDocument(yaml);
  if (doc.errors.length || !isMap(doc.contents) || doc.contents.flow) {
    throw new DraftError('메모를 저장하려면 글 앞부분의 YAML 형식을 확인하세요.');
  }
  const pair = doc.contents.items.find(item => item.key?.value === 'memo');
  if (pair && (!isScalar(pair.value) || !pair.key.range || !pair.value.range)) {
    throw new DraftError('메모는 텍스트로 입력하세요.');
  }
  const from = opening.length + (pair ? pair.key.range[0] : yaml.length);
  const to = pair ? opening.length + pair.value.range[2] : from;
  return { from, to, eol: opening.endsWith('\r\n') ? '\r\n' : '\n' };
}

export function postVersion(source, meta) {
  if (!Object.hasOwn(meta, 'memo')) return hash(source);
  const { from, to } = memoSpan(source);
  return hash(source.slice(0, from) + source.slice(to));
}

function replaceMemo(source, memo) {
  const { from, to, eol } = memoSpan(source);
  const line = memo ? stringify({ memo }, { lineWidth: 0 }).replaceAll('\n', eol) : '';
  const next = source.slice(0, from) + line + source.slice(to);
  const before = splitDocument(source);
  if (memo) before.meta.memo = memo;
  else delete before.meta.memo;
  if (!isDeepStrictEqual(before, splitDocument(next))) {
    throw new DraftError('다른 항목을 변경하지 않고 메모를 저장할 수 없습니다.');
  }
  return next;
}

export async function openPost(slug) {
  // Only paths discovered in the collection are eligible for reading.
  const post = (await originals()).find(item => item.slug === slug);
  if (!post) throw new DraftError('게시글을 찾을 수 없습니다.', 404);
  const source = await readFile(post.path, 'utf8');
  const doc = splitDocument(source);
  return { ...doc, slug, original: slug, originalHash: postVersion(source, doc.meta) };
}

export function draftPath(id) {
  if (!uuid.test(id)) throw new DraftError('잘못된 초안 번호입니다.');
  return join(draftsRoot, id + '.mdx');
}

function currentDraft(id) {
  const path = draftPath(id);
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return null;
  const source = readFileSync(path, 'utf8');
  const { meta, body } = splitDocument(source);
  const { _draft, ...fields } = meta;
  return { ..._draft, id, meta: fields, body, revision: hash(source) };
}

export function openDraft(id) {
  const draft = currentDraft(id);
  if (!draft) throw new DraftError('초안을 찾을 수 없습니다.', 404);
  return draft;
}

// Bound concurrent file reads even for large archives.
export async function mapFiles(files, read) {
  const results = [];
  for (let i = 0; i < files.length; i += 16) {
    results.push(...await Promise.all(files.slice(i, i + 16).map(read)));
  }
  return results;
}

// Keep original Markdown bytes in the same private trash as drafts. The
// filename carries the slug and extension, so no YAML or sidecar is needed.
const postId = /^post\.([a-z0-9]+(?:-[a-z0-9]+)*)\.(mdx?)$/;
const archivedPost = /^post\.([a-z0-9]+(?:-[a-z0-9]+)*)\.(\d{13})\.(mdx?)$/;
export const archivedSlug = name => archivedPost.exec(name)?.[1];

function hasPrivateSection(source) {
  if (!source.includes('<private>')) return false;
  // Drafts can be incomplete while the author is typing.
  try { return privateSections(source.slice(frontmatter(source)[0].length)).length > 0; }
  catch { return false; }
}

async function listPrivateDocuments(dir, titlesOnly = false) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const items = await mapFiles(entries, async entry => {
    if (!entry.isFile()) return;
    const post = dir === trashRoot && archivedPost.exec(entry.name);
    const parts = entry.name.slice(0, -4).split('.');
    const id = post ? 'post.' + post[1] + '.' + post[3] : parts[0];
    const timestamp = post ? post[2] : parts[1];
    if (!post && (!entry.name.endsWith('.mdx') || !uuid.test(id) ||
                   parts.length !== (dir === trashRoot ? 2 : 1))) return;
    if (dir === trashRoot && !/^\d{13}$/.test(timestamp)) return;
    const source = await readFile(join(dir, entry.name), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (source === undefined) return; // Moved while the list was loading.
    const { meta } = splitDocument(source, true);
    if (post) return { id, slug: post[1], meta, post: true, revision: hash(source), deletedAt: Number(timestamp) };
    const { slug, savedAt } = meta._draft;
    if (titlesOnly) return { id, slug, original: meta._draft.original, savedAt, title: meta.title };
    return { id, slug, savedAt, meta, inlinePrivate: dir === draftsRoot && hasPrivateSection(source),
      revision: hash(source), deletedAt: Number(timestamp ?? 0) };
  });
  return items.filter(item => item !== undefined);
}

// Only _draft.original identifies an edit. A new post can have the same title or slug.
export async function editDraftId(original) {
  if (!original) return;
  let latest;
  for (const draft of await listPrivateDocuments(draftsRoot, true)) {
    if (draft.original === original && (!latest || draft.savedAt > latest.savedAt)) latest = draft;
  }
  return latest?.id;
}

export async function draftTitles() {
  const drafts = await listPrivateDocuments(draftsRoot, true);
  drafts.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  return drafts.map(({ id, slug, title }) => ({
    key: 'draft=' + id, title: title || '제목 없음', hint: '초안 · ' + (slug || '슬러그 없음'),
  }));
}

export async function listTrash() {
  return (await listPrivateDocuments(trashRoot)).sort((a, b) => b.deletedAt - a.deletedAt);
}

// Bind confirmation to the complete set displayed in this tab, including deletion times.
export function trashRevision(entries) {
  return hash(entries.map(({ id, deletedAt, revision }) => id + '.' + deletedAt + '.' + revision).sort().join('\n'));
}

export async function emptyTrash(revision) {
  const version = documentVersion;
  const entries = await listTrash();
  if (!entries.length || version !== documentVersion || trashRevision(entries) !== revision) {
    throw new DraftError('휴지통이 변경됐습니다. 새로고침한 뒤 목록을 다시 확인하세요.', 409);
  }
  // No await after verification. Only remove regular draft files listed by listTrash.
  documentVersion++;
  for (const { id, deletedAt } of entries) rmSync(trashPath(id, deletedAt));
}

function trashPath(id, deletedAt) {
  const post = postId.exec(id);
  if (!post && !uuid.test(id)) throw new DraftError('잘못된 휴지통 항목입니다.');
  const base = post ? 'post.' + post[1] : id;
  return join(trashRoot, base + '.' + deletedAt + '.' + (post ? post[2] : 'mdx'));
}

// Publish a complete file on the destination mount without replacing an existing file.
function installCopy(path, contents) {
  const temp = join(dirname(path), '.' + randomUUID() + '.tmp');
  try {
    writeFileSync(temp, contents, { flag: 'wx', mode: 0o600, flush: true });
    linkSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

// Only restore through the normal two-edition release. Keep the archived
// bytes untouched until both builds and all conflict checks have succeeded.
export function restoredPost({ id, deletedAt, revision }) {
  const match = postId.exec(id);
  if (!match || !/^\d{13}$/.test(String(deletedAt))) throw new DraftError('휴지통 항목을 확인하세요.');
  const [, slug, extension] = match;
  const archive = trashPath(id, deletedAt);
  if (!lstatSync(archive, { throwIfNoEntry: false })?.isFile() || ['.md', '.mdx'].some(ext =>
    lstatSync(postPath(slug, ext), { throwIfNoEntry: false }))) {
    throw new DraftError('휴지통 항목이 변경됐거나 같은 주소의 글이 있습니다.', 409);
  }
  const raw = readFileSync(archive, 'utf8');
  if (hash(raw) !== revision) throw new DraftError('휴지통 항목이 변경됐습니다.', 409);
  const { meta } = splitDocument(raw, true);
  let source = raw;
  if (meta.private !== true) {
    const [, opening, yaml] = frontmatter(raw);
    const value = parseDocument(yaml).get('private', true);
    if (value === undefined) {
      source = opening + 'private: true' + (opening.endsWith('\r\n') ? '\r\n' : '\n') + raw.slice(opening.length);
    } else if (isScalar(value) && value.range) {
      source = raw.slice(0, opening.length + value.range[0]) + 'true' + raw.slice(opening.length + value.range[1]);
    }
    if (!isDeepStrictEqual(splitDocument(source, true).meta, { ...meta, private: true })) {
      throw new DraftError('비공개로 복원할 수 없습니다. YAML 형식을 확인하세요.', 422);
    }
  }
  return { slug, path: postPath(slug, '.' + extension), archive, source, previous: postVersion(raw, meta),
    next: postVersion(source, meta) };
}

export async function restorePost(request, activate) {
  const entries = await listPrivateDocuments(trashRoot);
  const { slug, path, archive, source, previous, next } = restoredPost(request);
  const edits = [];
  // Only rebase edits of this exact original. A different article may have
  // reused the slug while this one was in the trash.
  for (const item of entries) {
    const draft = item.meta._draft;
    if (item.post || draft?.original !== slug || draft.originalHash !== previous ||
        (previous === next && item.meta.private === true)) continue;
    const file = trashPath(item.id, item.deletedAt);
    const raw = readFileSync(file, 'utf8');
    if (hash(raw) !== item.revision) throw new DraftError('수정 초안이 변경됐습니다.', 409);
    const { meta, body } = splitDocument(raw);
    meta.private = true;
    meta._draft.originalHash = next;
    const text = serializePost(meta, body);
    if (!isDeepStrictEqual(splitDocument(text), { meta, body })) {
      throw new DraftError('수정 초안을 안전하게 복원할 수 없습니다.', 409);
    }
    edits.push({ file, raw, text });
  }
  const changed = [];
  installCopy(path, source);
  try {
    for (const edit of edits) {
      writeDocument(edit.file, edit.text);
      changed.push(edit);
    }
    activate();
  } catch (error) {
    rmSync(path);
    for (const edit of changed) writeDocument(edit.file, edit.raw);
    throw error;
  }
  renamedDocuments();
  try { rmSync(archive); } catch (error) { console.error('Archive cleanup failed', error); }
}

// The timestamp identifies a particular deletion, not just a draft ID.
export async function changeTrash({ action, id, revision, deletedAt }) {
  const post = postId.exec(id);
  if (post && action !== 'purge') throw new DraftError('게시글 복원은 재빌드가 필요합니다.');
  const active = post ? null : draftPath(id);
  const moving = action === 'trash';
  if (moving) deletedAt = Date.now();
  if ((!moving && action !== 'restore' && action !== 'purge') ||
      !Number.isSafeInteger(deletedAt) || !/^\d{13}$/.test(String(deletedAt))) {
    throw new DraftError('잘못된 휴지통 요청입니다.');
  }
  const trashed = trashPath(id, deletedAt);
  const source = moving ? active : trashed;
  const target = moving ? trashed : active;
  if (!lstatSync(source, { throwIfNoEntry: false })?.isFile()) {
    throw new DraftError('대상을 찾을 수 없습니다. 목록을 새로고침하세요.', 404);
  }
  const contents = readFileSync(source);
  if (hash(contents) !== revision) {
    throw new DraftError('휴지통 항목이나 초안이 변경됐습니다. 목록을 새로고침하세요.', 409);
  }
  if (action === 'purge') {
    rmSync(source);
    documentVersion++;
    return;
  }
  if (action === 'restore') {
    const { original, originalHash } = splitDocument(contents.toString('utf8'), true).meta._draft;
    if (original) {
      // A replacement may have been started under a different ID. Leave both
      // files where they are on conflict, including concurrent restores or saves.
      const version = documentVersion;
      const base = await openPost(original).catch(error => {
        if (error instanceof DraftError && error.status === 404) {
          throw new DraftError('수정 초안의 원본이 없습니다. 게시글을 먼저 복원해 주세요.', 409);
        }
        throw error;
      });
      if (base.originalHash !== originalHash) {
        throw new DraftError('원본과 다른 버전의 초안입니다. 같은 주소의 글에 연결할 수 없습니다.', 409);
      }
      if (await editDraftId(original)) {
        throw new DraftError('이 글에 수정 중인 초안이 있습니다. 복원하려면 먼저 현재 초안을 휴지통으로 옮겨 주세요.', 409);
      }
      if (version !== documentVersion) {
        throw new DraftError('검사 중 글이 변경됐습니다. 목록을 새로고침한 뒤 다시 복원하세요.', 409);
      }
    }
  }
  if (lstatSync(target, { throwIfNoEntry: false })) {
    throw new DraftError('같은 번호의 초안이 이미 있습니다. 목록을 새로고침하세요.', 409);
  }
  mkdirSync(moving ? trashRoot : draftsRoot, { recursive: true, mode: 0o700 });
  renameSync(source, target);
  titleVersion++;
  documentVersion++;
}

export async function listDocuments() {
  const drafts = await listPrivateDocuments(draftsRoot);
  const posts = await mapFiles(await originals(), async ({ path, slug }) => {
    const source = await readFile(path, 'utf8');
    const { meta } = splitDocument(source, true);
    return { slug, meta, inlinePrivate: hasPrivateSection(source), revision: hash(source) };
  });
  // An edit draft shares the original's current memo, even after restoration.
  const memos = new Map(posts.map(post => [post.slug, post.meta.memo]));
  for (const draft of drafts) {
    if (draft.meta._draft.original) draft.meta.memo = memos.get(draft.meta._draft.original);
  }
  drafts.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  posts.sort((a, b) => String(b.meta.pubDate ?? '').localeCompare(String(a.meta.pubDate ?? '')));
  return { posts, drafts };
}

// Validate both the post and the exact edit shown at confirmation. Recheck
// after building because another tab can autosave during a release.
export async function checkRemoval(request, path) {
  const { slug, revision, edit } = request;
  const version = documentVersion;
  const matches = (await listPrivateDocuments(draftsRoot, true)).filter(d => d.original === slug);
  const stale = () => new DraftError('게시글이나 초안이 변경됐습니다. 목록을 새로고침하세요.', 409);
  if (matches.length > 1) throw new DraftError('수정 초안이 여러 개입니다. 초안을 먼저 정리하세요.', 409);
  if (version !== documentVersion || matches[0]?.id !== edit?.id ||
      !lstatSync(path, { throwIfNoEntry: false })?.isFile() ||
      hash(readFileSync(path)) !== revision || (edit && currentDraft(edit.id)?.revision !== edit.revision)) throw stale();
  return version;
}

export function archivePost(request, path, version, activate) {
  if (version !== documentVersion) throw new DraftError('삭제 전 글이 변경됐습니다. 다시 확인하세요.', 409);
  const { slug, edit, revision } = request;
  const deletedAt = Date.now();
  const id = 'post.' + slug + (path.endsWith('.mdx') ? '.mdx' : '.md');
  const archived = trashPath(id, deletedAt);
  const retired = path + '.' + randomUUID() + '.removed';
  const draft = edit && draftPath(edit.id);
  const removed = edit && trashPath(edit.id, deletedAt);
  if (removed && lstatSync(removed, { throwIfNoEntry: false })) throw new DraftError('휴지통 항목이 겹칩니다.', 409);
  mkdirSync(trashRoot, { recursive: true, mode: 0o700 });
  const contents = readFileSync(path);
  if (hash(contents) !== revision) throw new DraftError('게시글이 변경됐습니다.', 409);
  // Stage across mounts by copying. All renames and rollback stay on one mount.
  let moved = false, movedDraft = false;
  installCopy(archived, contents);
  try {
    renameSync(path, retired);
    moved = true;
    if (draft) {
      renameSync(draft, removed);
      movedDraft = true;
    }
    // External edits can land between validation and the renames.
    if (hash(readFileSync(retired)) !== revision || (movedDraft && hash(readFileSync(removed)) !== edit.revision)) {
      throw new DraftError('삭제 중 게시글이나 초안이 변경됐습니다. 목록을 새로고침하세요.', 409);
    }
    activate();
  } catch (error) {
    if (movedDraft) renameSync(removed, draft);
    if (moved) renameSync(retired, path);
    rmSync(archived);
    throw error;
  }
  renamedDocuments();
  try { rmSync(retired); } catch (error) { console.error('Post cleanup failed', error); }
}

export async function validateChoices(group, ids) {
  const available = new Set((await galleryFiles(group)).map(g => g.id));
  if (ids.some(id => !available.has(id))) throw new DraftError('선택한 갤러리를 찾을 수 없습니다.');
}

export function serializePost(meta, body) {
  const { title, categories, mcategories, description, image, pubDate, updDate, ...extra } = meta;
  const ordered = {
    title: title?.trim(), categories: orderedCategories(categories), mcategories: orderedCategories(mcategories, true),
    description: description?.trim(), image, pubDate, updDate, ...extra,
  };
  return '---\n' + stringify(ordered, { lineWidth: 0 }) + '---\n' + body;
}

function setImage(meta, value) {
  if (value !== undefined && value !== meta.image) {
    const src = value.trim();
    if (!src) delete meta.image;
    else if (src.startsWith('uploads/') && uploadName.test(src.slice(8))) meta.image = src;
    else {
      const name = coverName(src);
      if (!name) throw new DraftError('섬네일 파일명과 확장자를 확인하세요.');
      meta.image = name;
    }
  }
}

// datetime-local omits zero seconds. Front matter always uses wall time at UTC+9.
function postDate(value, label) {
  const full = value.length === 16 ? value + ':00' : value;
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(full) || full.startsWith('0000') ||
      new Date(full + 'Z').toJSON() !== full + '.000Z') {
    throw new DraftError(label + '을 확인하세요.', 422);
  }
  return full;
}

export async function saveDraft(input) {
  const checkedVersion = galleryVersion;
  const { id, revision, original, slug, title, description, body, categories, mcategories } = input;
  const path = draftPath(id);
  if (original && slug !== original) throw new DraftError('기존 글의 슬러그를 유지해 주세요.', 409);
  if (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug !== original) {
    throw new DraftError('슬러그에는 영문 소문자, 숫자와 단어 사이의 하이픈만 쓸 수 있습니다.');
  }
  // Body-only autosaves need no collection scans. Recheck the draft after any I/O.
  let current = currentDraft(id);
  const checks = [];
  if (slug && slug !== original && slug !== current?.slug) {
    checks.push(originals().then(posts => {
      if (posts.some(p => p.slug === slug)) throw new DraftError('같은 슬러그를 가진 게시글이 있습니다.');
    }));
  }
  if (categories.some(key => !current?.meta.categories?.includes(key))) {
    checks.push(validateChoices('gallery', categories));
  }
  if (mcategories.some(key => !current?.meta.mcategories?.includes(key))) {
    checks.push(validateChoices('minor-gallery', mcategories));
  }
  let base;
  if (checks.length || (!revision && original)) {
    [base] = await Promise.all([!revision && original ? openPost(original) : null, ...checks]);
    if (base) {
      // Two tabs may have opened the original before either saved. Repeat only
      // if the active draft list changed while reading, then write without awaiting.
      let version;
      do {
        version = titleVersion;
        if (await editDraftId(original)) {
          throw new DraftError('이 글의 초안이 이미 있습니다. 작성한 내용을 복사한 뒤 목록에서 초안을 열어 주세요.', 409);
        }
      } while (version !== titleVersion);
    }
    current = currentDraft(id);
  }
  // Keep the version check and atomic replacement together in this single Node process.
  if (galleryVersion !== checkedVersion) throw new DraftError('갤러리가 변경됐습니다. 다시 저장하세요.', 409);
  if ((current?.revision ?? '') !== revision ||
      (current && current.original !== original) ||
      (base && base.originalHash !== input.originalHash)) {
    throw new DraftError('다른 곳에서 글이 변경됐습니다. 작성한 내용을 복사한 뒤 다시 열어 주세요.', 409);
  }
  const savedAt = new Date().toISOString();
  const source = current ?? base;
  const meta = {
    ...source?.meta, title, description, categories, mcategories,
    _draft: { slug, original, originalHash: source?.originalHash ?? '', savedAt },
  };
  if (original) {
    if (input.pubDate !== undefined) meta.pubDate = postDate(input.pubDate, '작성일');
    if (input.updDate === '') delete meta.updDate;
    else if (input.updDate !== undefined) meta.updDate = postDate(input.updDate, '수정일');
  }
  setImage(meta, input.image);
  if (input.personal === null) delete meta.personal;
  else if (input.personal) {
    const { title, description, body, image } = input.personal;
    meta.personal = { title: title.trim(), description: description.trim(), body };
    setImage(meta.personal, image);
  }
  // A missing field preserves an existing choice, but new drafts start private.
  if (input.private === true || (!source && input.private === undefined)) meta.private = true;
  else if (input.private === false) delete meta.private;
  if (original) delete meta.memo;
  else if (input.memo !== undefined) {
    if (input.memo.trim()) meta.memo = input.memo.trim();
    else delete meta.memo;
  }
  const text = serializePost(meta, body);
  mkdirSync(draftsRoot, { recursive: true, mode: 0o700 });
  writeDocument(path, text);
  if (!current || current.slug !== slug || current.meta.title !== title?.trim()) titleVersion++;
  return { revision: hash(text), savedAt };
}

function writeDocument(path, text, mode = 0o600) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, text, { flag: 'wx', mode, flush: true });
    renameSync(temporary, path);
    documentVersion++;
  } finally {
    rmSync(temporary, { force: true });
  }
}

// Called after resolving the original path. Keep the final check and rename
// synchronous, just like saveDraft. Never create a draft for a memo-only edit.
export function saveMemo(input, path) {
  const original = 'original' in input;
  if (!original) path = draftPath(input.id);
  const stat = path && lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new DraftError('글을 찾을 수 없습니다.', 404);
  const source = readFileSync(path, 'utf8');
  const { meta } = splitDocument(source, true);
  const stale = original
    ? postVersion(source, meta) !== input.originalHash || (meta.memo ?? '') !== input.previous
    : meta._draft?.original || hash(source) !== input.revision;
  if (stale) throw new DraftError('글이나 메모가 변경됐습니다. 새로 열어 확인하세요.', 409);
  const memo = input.memo.trim();
  if ((meta.memo ?? '') !== memo) {
    const next = replaceMemo(source, memo);
    writeDocument(path, next, stat.mode & 0o777);
    return { memo, revision: original ? undefined : hash(next) };
  }
  return { memo, revision: input.revision };
}
