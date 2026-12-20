import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import sharp from 'sharp';
import { catalog, galleryEntries } from './galleries.mjs';
import { documents, imageFiles, dirs, kinds } from './inventory.mjs';
import { liveSlugs } from './publish.mjs';
import { maxImageBytes } from '../image-options.mjs';
import { cachedImage, fileVersion } from './image-cache.mjs';

function mediaReferences(body, meta) {
  const clean = body.replace(/^\s*(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1\s*$/gm, '').replace(/\x60[^\x60\n]*\x60/g, '');
  const refs = new Set();
  const remember = value => {
    if (/^(?:https?:)?\/\//i.test(value)) return;
    const match = /(?:^|\/)(imgs|uploads)\/([^?#]+)/.exec(value);
    if (!match) return;
    let name = match[2];
    try { name = decodeURIComponent(name); } catch { /* Keep the literal name. */ }
    refs.add((match[1] === 'imgs' ? 'assets' : 'uploads') + '/' + name);
  };
  if (typeof meta.image === 'string') remember(meta.image);
  for (const match of clean.matchAll(/\bsrc\s*(?:=|:)\s*\{?\s*["']([^"'\n]+)["']|!\[[^\]\n]*\]\(([^\s)]+)|\bfrom\s+["']([^"'\n]+)["']/g)) {
    remember(match[1] || match[2] || match[3]);
  }
  return { clean, refs };
}

async function inventory(scopes) {
  const files = new Map();
  for await (const file of imageFiles(scopes)) {
    const stat = await lstat(file.path, { bigint: true });
    if (!stat.isFile()) continue;
    files.set(file.key, { ...file, size: Number(stat.size), version: fileVersion(file.path, stat) });
  }
  return files;
}

// Gallery thumbnails and article images have separate reference sources.
async function addUsage(files) {
  const scopes = new Set([...files.values()].map(file => file.scope));
  if (kinds.some(kind => scopes.has(kind))) {
    for (const g of await galleryEntries()) files.get(g.image)?.used.add(g.kind + '/' + g.id);
  }
  if (scopes.has('assets') || scopes.has('uploads')) {
    for await (const { label, body, meta } of documents({ imageReferencesOnly: true })) {
      if (!meta) continue;
      for (const key of mediaReferences(body, meta).refs) files.get(key)?.used.add(label);
    }
  }
}

export async function mediaPage(scope, query, requestedPage) {
  const items = await inventory(Object.hasOwn(dirs, scope) ? [scope] : Object.keys(dirs));
  const term = query.toLowerCase();
  for (const file of items.values()) file.used = new Set();
  // Only a usage search needs references for files outside this page.
  if (term) await addUsage(items);
  const matches = [...items.values()].filter(file => !term ||
    [file.name, ...file.used].join(' ').toLowerCase().includes(term));
  matches.sort((a,b) => b.size - a.size || a.key.localeCompare(b.key));
  const pages = Math.max(1, Math.ceil(matches.length / 40));
  const page = Math.min(pages, Math.max(1, requestedPage || 1));
  const batch = matches.slice((page - 1) * 40, page * 40);
  if (!term) await addUsage(new Map(batch.map(file => [file.key, file])));
  await Promise.all(batch.map(async file => { file.dimensions = await dimensions(file); }));
  return { batch, page, pages, total: matches.length, bytes: matches.reduce((sum, file) => sum + file.size, 0) };
}

export async function duplicateGroups() {
  const files = await inventory(Object.keys(dirs));
  return duplicates([...files.values()]);
}

// Inspect only literal local references. Never execute MDX or contact linked sites.
export async function inspect() {
  const files = new Set();
  for await (const file of imageFiles(Object.keys(dirs))) files.add(file.key);
  const issues = [];
  const report = (label, url, message) => issues.push({ label, url, message });
  const { galleries, groups } = await catalog({ includeImages: false });
  const groupIds = new Set(groups.map(group => group.id));
  const ids = new Set(galleries.map(g => g.kind + '/' + g.id));
  for (const g of galleries) {
    const label = g.kind + '/' + g.id;
    if (g.kind === 'minor-gallery' && !groupIds.has(g.group)) {
      report(label, '/galleries/', '없는 마이너 그룹 · ' + (g.group || '미지정'));
    }
    if ((g.image || g.kind === 'gallery') && !files.has(g.image)) report(label, '/galleries/', '썸네일 확인 · ' + (g.thumbnail || '미지정'));
  }
  const live = await liveSlugs();
  const posts = new Set();
  const links = [];
  let count = 0;
  for await (const { label, url, error, meta, body } of documents()) {
    count++;
    if (error || !meta) { report(label, '', error || '문서 정보 없음'); continue; }
    if (url.startsWith('/write/?post=')) posts.add(decodeURIComponent(url.split('=')[1]));
    if (!meta.categories?.length) report(label, url, '일반 갤러리 미지정');
    for (const [kind, list] of [['gallery', meta.categories], ['minor-gallery', meta.mcategories]]) {
      if (list == null) continue;
      if (!Array.isArray(list)) { report(label, url, kind + ' 목록 형식 확인'); continue; }
      for (const id of list) if (!ids.has(kind + '/' + id)) report(label, url, '없는 갤러리 · ' + kind + '/' + id);
    }
    const { clean, refs } = mediaReferences(body, meta);
    for (const key of refs) {
      if (!files.has(key)) report(label, url, '없는 이미지 · ' + key);
    }
    for (const match of clean.matchAll(/(?:\]\(\s*|\bhref\s*=\s*["'])(?:https:\/\/(?:www\.)?musik\.gallery)?\/(g|m|posts)\/([a-z0-9-]+)(?=[/?#)"'\s]|$)/gi)) {
      links.push({ label, url, prefix: match[1], id: match[2] });
    }
  }
  for (const { label, url, prefix, id } of links) {
    if (prefix === 'posts' ? !(live ?? posts).has(id) : !ids.has((prefix === 'g' ? 'gallery/' : 'minor-gallery/') + id)) {
      report(label, url, '내부 링크 확인 · /' + prefix + '/' + id + '/');
    }
  }
  for (const slug of live ?? []) if (!posts.has(slug)) report(slug, '', '발행된 글의 원본 없음');
  return { imageCount: files.size, issues, count };
}

// Hash only same-size candidates and stream them one at a time.
async function duplicates(files) {
  const sizes = Map.groupBy(files, file => file.size);
  const hashes = new Map();
  for (const group of sizes.values()) {
    if (group.length < 2) continue;
    for (const file of group) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file.path)) hash.update(chunk);
      const key = hash.digest('hex');
      if (!hashes.has(key)) hashes.set(key, []);
      hashes.get(key).push(file);
    }
  }
  return [...hashes.values()].filter(group => group.length > 1);
}

async function dimensions(file) {
  if (file.size > maxImageBytes || /\.svg$/i.test(file.name)) return '';
  try {
    return await cachedImage('dimensions:' + file.version, async () => {
      const { width, height } = await sharp(file.path, { limitInputPixels: 50_000_000 }).metadata();
      return width + ' × ' + height;
    });
  } catch { return '이미지 확인 필요'; }
}
