import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { parse, stringify } from 'yaml';
import { contentRoot, draftsRoot } from '../../paths.mjs';

export class DraftError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const folder = join(contentRoot, 'post');
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hash = text => createHash('sha256').update(text).digest('hex');

// Treat MDX as text. Never import, compile or execute a draft in this process.
function splitDocument(text) {
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$(?:\n)?/m.exec(text);
  if (!match || match.index !== 0) throw new Error('문서 앞부분의 YAML을 확인하세요.');
  const meta = parse(match[1], { maxAliasCount: 0 });
  return { meta, body: text.slice(match[0].length).replace(/\r\n/g, '\n') };
}

async function files(dir, pattern) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter(entry => entry.isFile() && pattern.test(entry.name))
    .map(entry => join(entry.parentPath, entry.name));
}

async function galleryFiles(group) {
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

export async function listDocuments() {
  const entries = await readdir(draftsRoot, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const draftFiles = entries.filter(e => e.isFile() && e.name.endsWith('.mdx') && uuid.test(e.name.slice(0, -4)));
  const drafts = await Promise.all(draftFiles.map(async entry => {
    const id = entry.name.slice(0, -4);
    const { meta } = splitDocument(await readFile(draftPath(id), 'utf8'));
    return { id, slug: meta._draft.slug, savedAt: meta._draft.savedAt, meta };
  }));
  const posts = await Promise.all((await originals()).map(async ({ path, slug }) => {
    const { meta } = splitDocument(await readFile(path, 'utf8'));
    return { slug, meta };
  }));
  drafts.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  posts.sort((a, b) => String(b.meta.updDate ?? b.meta.pubDate).localeCompare(String(a.meta.updDate ?? a.meta.pubDate)));
  return { posts, drafts };
}

export async function saveDraft(input) {
  const { id, revision, original, slug, title, description, body, categories, mcategories } = input;
  const path = draftPath(id);
  if (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug !== original) {
    throw new DraftError('슬러그에는 영문 소문자, 숫자와 단어 사이의 하이픈만 쓸 수 있습니다.');
  }
  const [regular, minor, posts] = await Promise.all([
    galleryFiles('gallery'), galleryFiles('minor-gallery'), originals(),
  ]);
  if (slug && posts.some(p => p.slug === slug && slug !== original)) {
    throw new DraftError('같은 슬러그를 가진 게시글이 있습니다.');
  }
  if (categories.some(id => !regular.some(g => g.id === id)) ||
      mcategories.some(id => !minor.some(g => g.id === id))) {
    throw new DraftError('선택한 갤러리를 찾을 수 없습니다.');
  }
  const base = !revision && original ? await openPost(original) : null;
  // Keep the version check and atomic replacement together in this single Node process.
  const current = currentDraft(id);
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
  } finally {
    rmSync(temporary, { force: true });
  }
  return { revision: hash(text), savedAt };
}
