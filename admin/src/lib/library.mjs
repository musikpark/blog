import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { parse, stringify } from 'yaml';
import { contentRoot, draftsRoot, trashRoot } from '../../paths.mjs';

export class DraftError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const folder = join(contentRoot, 'post');
// A delete scans several folders asynchronously. Detect moves and autosaves
// during that scan, and invalidate in-flight gallery checks after a delete.
let documentVersion = 0;
let galleryVersion = 0;
export const documentRevision = () => documentVersion;
export const galleryDeleted = () => { galleryVersion++; };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hash = text => createHash('sha256').update(text).digest('hex');

// Treat MDX as text. Never import, compile or execute a draft in this process.
export function splitDocument(text, metadataOnly = false) {
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$(?:\n)?/m.exec(text);
  if (!match || match.index !== 0) throw new Error('문서 앞부분의 YAML을 확인하세요.');
  const meta = parse(match[1], { maxAliasCount: 0 });
  return { meta, body: metadataOnly ? '' : text.slice(match[0].length).replace(/\r\n/g, '\n') };
}

async function files(dir, pattern) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter(entry => entry.isFile() && pattern.test(entry.name))
    .map(entry => join(entry.parentPath, entry.name));
}

export async function galleryFiles(group) {
  const root = join(contentRoot, group);
  const paths = await files(root, /\.ya?ml$/);
  return paths.map(path => ({
    path, id: relative(root, path).split(sep).join('/').replace(/\.ya?ml$/, ''),
  }));
}

export async function galleries(group) {
  const choices = await Promise.all((await galleryFiles(group)).map(async ({ id, path }) => {
    const { title } = parse(await readFile(path, 'utf8'));
    return { id, title };
  }));
  return choices.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
}

export async function originals() {
  const paths = await files(folder, /^[^_].*\.mdx?$/);
  return paths.map(path => ({
    path, slug: relative(folder, path).split(sep).join('/').replace(/\.mdx?$/, ''),
  }));
}

export async function openPost(slug) {
  // Only paths discovered in the collection are eligible for reading.
  const post = (await originals()).find(item => item.slug === slug);
  if (!post) throw new DraftError('게시글을 찾을 수 없습니다.', 404);
  const source = await readFile(post.path, 'utf8');
  return { ...splitDocument(source), slug, original: slug, originalHash: hash(source) };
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

async function listDrafts(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const drafts = await Promise.all(entries.map(async entry => {
    if (!entry.isFile() || !entry.name.endsWith('.mdx')) return;
    const parts = entry.name.slice(0, -4).split('.');
    const [id, timestamp] = parts;
    if (!uuid.test(id) || parts.length !== (dir === trashRoot ? 2 : 1)) return;
    if (dir === trashRoot && !/^\d{13}$/.test(timestamp)) return;
    const source = await readFile(join(dir, entry.name), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (source === undefined) return; // Moved while the list was loading.
    const { meta } = splitDocument(source, true);
    return { id, slug: meta._draft.slug, savedAt: meta._draft.savedAt, meta,
      revision: hash(source), deletedAt: Number(timestamp ?? 0) };
  }));
  return drafts.filter(draft => draft !== undefined);
}

export async function listTrash() {
  return (await listDrafts(trashRoot)).sort((a, b) => b.deletedAt - a.deletedAt);
}

// Keep the revision check and move synchronous, just like saveDraft. The timestamp
// identifies a particular deletion so an old trash tab cannot purge a later one.
export function changeTrash({ action, id, revision, deletedAt }) {
  const active = draftPath(id);
  const moving = action === 'trash';
  if (moving) deletedAt = Date.now();
  if ((!moving && action !== 'restore' && action !== 'purge') ||
      !Number.isSafeInteger(deletedAt) || !/^\d{13}$/.test(String(deletedAt))) {
    throw new DraftError('잘못된 휴지통 요청입니다.');
  }
  const trashed = join(trashRoot, id + '.' + deletedAt + '.mdx');
  const source = moving ? active : trashed;
  const target = moving ? trashed : active;
  if (!lstatSync(source, { throwIfNoEntry: false })?.isFile()) {
    throw new DraftError('초안을 찾을 수 없습니다. 목록을 새로고침하세요.', 404);
  }
  if (hash(readFileSync(source)) !== revision) {
    throw new DraftError('초안이 변경됐습니다. 목록을 새로고침하세요.', 409);
  }
  if (action === 'purge') {
    rmSync(source);
    return;
  }
  if (lstatSync(target, { throwIfNoEntry: false })) {
    throw new DraftError('같은 번호의 초안이 이미 있습니다. 목록을 새로고침하세요.', 409);
  }
  mkdirSync(moving ? trashRoot : draftsRoot, { recursive: true, mode: 0o700 });
  renameSync(source, target);
  documentVersion++;
}

export async function listDocuments() {
  const drafts = await listDrafts(draftsRoot);
  const posts = await Promise.all((await originals()).map(async ({ path, slug }) => {
    const { meta } = splitDocument(await readFile(path, 'utf8'), true);
    return { slug, meta };
  }));
  drafts.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  posts.sort((a, b) => String(b.meta.updDate ?? b.meta.pubDate).localeCompare(String(a.meta.updDate ?? a.meta.pubDate)));
  return { posts, drafts };
}

async function validateChoices(group, ids) {
  const available = new Set((await galleryFiles(group)).map(g => g.id));
  if (ids.some(id => !available.has(id))) throw new DraftError('선택한 갤러리를 찾을 수 없습니다.');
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
  const text = '---\n' + stringify(meta, { lineWidth: 0 }) + '---\n' + body;
  mkdirSync(draftsRoot, { recursive: true, mode: 0o700 });
  const temporary = join(draftsRoot, randomUUID() + '.tmp');
  try {
    writeFileSync(temporary, text, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temporary, path);
    documentVersion++;
  } finally {
    rmSync(temporary, { force: true });
  }
  return { revision: hash(text), savedAt };
}
