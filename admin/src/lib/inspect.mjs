import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { releasesRoot } from '../../paths.mjs';
import { join } from 'node:path';
import { parseBody } from './post-lint.mjs';
import { catalog } from './galleries.mjs';
import { documents, imageFiles, dirs } from './inventory.mjs';
import { liveSlugs } from './publish.mjs';
import { publicLinkPolicy } from '../../../src/lib/public-links.mjs';
import { coverName } from '../../../src/lib/post-thumbnail.mjs';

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
  if (typeof meta.image === 'string') {
    const name = coverName(meta.image);
    if (name) refs.add('assets/' + name);
    else remember(meta.image);
  }
  for (const match of clean.matchAll(/\bsrc\s*(?:=|:)\s*\{?\s*(["'])([^\n]*?)\1|!\[[^\]\n]*\]\(([^\s)]+)|\bfrom\s+["']([^"'\n]+)["']/g)) {
    remember(match[2] || match[3] || match[4]);
  }
  return refs;
}

// Only report literal characters. Keep intentional joiners in emoji and other scripts.
const invisible = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u00A0\u00AD\u061C\u200B\u200E\u200F\u202A-\u202F\u2060\u2066-\u2069\uFEFF]/gu;

export function inspectBody(tree, body, warn, link, check) {
  const definitions = new Map();
  for (const node of tree.children) {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
  }
  let depth = 1; // The post title is the page h1.
  const reported = new Set();
  function visit(node, insidePrivate = false) {
    const { start, end } = node.position;
    const hidden = insidePrivate || node.name === 'private';
    const line = start.line;
    check?.(node);
    if (node.type === 'heading') {
      if (node.depth > depth + 1) warn(line, '제목 단계 건너뛰기 · H' + depth + ' → H' + node.depth);
      depth = node.depth;
    } else if (node.type === 'text') {
      const source = body.slice(start.offset, end.offset);
      if (source.search(invisible) !== -1) {
        for (const [i, text] of source.split('\n').entries()) {
          for (const [char] of text.matchAll(invisible)) {
            const code = 'U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
            const key = (line + i) + ':' + code;
            if (reported.has(key)) continue;
            reported.add(key);
            warn(line + i, '보이지 않는 문자 · ' + code);
          }
        }
      }
    } else if (node.type === 'link') link(line, node.url, hidden);
    else if (node.type === 'linkReference') link(line, definitions.get(node.identifier), hidden);
    else if (node.type === 'wikiLink') link(line, node.data.hProperties.href, hidden);
    else if (node.type === 'html') {
      for (const match of node.value.matchAll(/<a\s+[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)) link(line, match[1], hidden);
    } else if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
      if (['code', 'pre', 'script', 'style'].includes(node.name)) return;
      if (node.name === 'a') {
        const href = node.attributes.find(attr => attr.name === 'href')?.value;
        if (typeof href === 'string') link(line, href, hidden);
      }
    }
    for (const child of node.children ?? []) visit(child, hidden);
  }
  if (body.startsWith('\uFEFF')) {
    warn(1, '보이지 않는 문자 · U+FEFF');
    body = body.slice(1);
  }
  visit(tree);
}

export function localPath(href, slug) {
  if (!href || /^[?#]/.test(href)) return;
  try {
    const base = 'https://musik.gallery/posts/' + encodeURIComponent(slug || '_') + '/';
    const url = new URL(href, base);
    if (!['http:', 'https:'].includes(url.protocol) || !['musik.gallery', 'www.musik.gallery', 'my.musik.gallery'].includes(url.hostname)) return;
    const path = decodeURIComponent(url.pathname);
    if (path === '/' || /[\\\0]|(?:^|\/)\.{1,2}(?:\/|$)/.test(path)) return;
    return path;
  } catch { /* Ignore malformed or dynamic paths. */ }
}

export async function exists(path, posts, galleries, edition = 'private') {
  const match = /^\/(posts|g|m)\/([^/]+)\/?$/.exec(path);
  if (match) {
    const [, kind, id] = match;
    return kind === 'posts' ? posts.has(id) : galleries.has((kind === 'g' ? 'gallery/' : 'minor-gallery/') + id);
  }
  if (!releasesRoot) return true;
  const file = join(releasesRoot, 'html', edition, path);
  try {
    const info = await lstat(file);
    return info.isDirectory() ? (await lstat(join(file, 'index.html'))).isFile() : info.isFile();
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ENAMETOOLONG'].includes(error.code)) return false;
    throw error;
  }
}

export async function duplicateGroups() {
  const files = [];
  for await (const file of imageFiles(Object.keys(dirs))) {
    const stat = await lstat(file.path);
    if (stat.isFile()) files.push({ ...file, size: stat.size });
  }
  return duplicates(files);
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
  const [live, visible] = await Promise.all([liveSlugs(), liveSlugs('public')]);
  const publicIds = kind => new Set(galleries.filter(g => g.kind === kind && !g.private).map(g => g.id));
  const main = publicIds('gallery'), minor = publicIds('minor-gallery');
  const publicPosts = new Set();
  const posts = new Set();
  const links = [];
  let count = 0;
  for await (const { label, url, error, meta, body } of documents()) {
    count++;
    if (error || !meta) { report(label, '', error || '문서 정보 없음'); continue; }
    const slug = url.startsWith('/write/?post=') ? decodeURIComponent(url.split('=')[1]) : meta._draft?.slug;
    if (slug && url.startsWith('/write/?post=')) posts.add(slug);
    if (!meta.categories?.length) report(label, url, '일반 갤러리 미지정');
    for (const [kind, list] of [['gallery', meta.categories], ['minor-gallery', meta.mcategories]]) {
      if (list == null) continue;
      if (!Array.isArray(list)) { report(label, url, kind + ' 목록 형식 확인'); continue; }
      for (const id of list) if (!ids.has(kind + '/' + id)) report(label, url, '없는 갤러리 · ' + kind + '/' + id);
    }
    const hidden = meta.private || (Array.isArray(meta.categories) && meta.categories.some(id => !main.has(id))) ||
      (Array.isArray(meta.mcategories) && meta.mcategories.some(id => !minor.has(id)));
    if (!hidden && slug && url.startsWith('/write/?post=') && (!visible || visible.has(slug))) publicPosts.add(slug);
    for (const variant of meta.personal ? [meta, meta.personal] : [meta]) {
      const edition = variant !== meta || (hidden && !meta.personal) ? 'private' : 'public';
      const text = variant === meta ? body : variant.body;
      const name = variant === meta ? label : label + ' · 개인용';
      const address = variant !== meta && url.startsWith('/write/') ? url + '&edition=personal' : url;
      for (const key of mediaReferences(text, variant)) {
        if (!files.has(key)) report(name, address, '없는 이미지 · ' + key);
      }
      const warn = (line, message) => {
        const target = address.startsWith('/write/') ? address + '&line=' + line : address;
        report(name, target, '본문 ' + line + '행 · ' + message);
      };
      let tree;
      try {
        tree = parseBody(text, label);
      } catch (error) {
        // A half-written component in a draft must not interrupt the remaining checks.
        report(name, address, '본문 검사 생략 · ' + error.message);
        continue;
      }
      inspectBody(tree, text, warn, (line, href, inlinePrivate) => {
        const path = localPath(href, slug);
        if (path) links.push({ path, href, slug, line, warn, edition: inlinePrivate ? 'private' : edition });
      });
    }
  }
  const allowed = publicLinkPolicy({
    posts: Array.from(publicPosts, id => ({ id })), galleriesById: main, minorsById: minor,
  });
  const checked = new Map();
  for (const { path, href, slug, line, warn, edition } of links) {
    const key = edition + ':' + path;
    if (!checked.has(key)) checked.set(key, await exists(path, live ?? posts, ids, edition));
    if (!checked.get(key)) warn(line, '내부 링크 확인 · ' + path);
    else if (edition === 'public' && !allowed(href, 'https://musik.gallery/posts/' + encodeURIComponent(slug || '_') + '/')) {
      warn(line, '공개용에서 제외되는 내부 링크 · ' + href);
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
