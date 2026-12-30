import { readFile, unlink } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import { parse } from 'parse5';
import { publicLinkPolicy } from './public-links.mjs';
import { walk } from './release-assets.mjs';

const image = /\.(?:avif|webp|png|apng|jpe?g|jfif|gif|svgz?|bmp|ico|tiff?|heic|jxl)$/i;
const site = 'https://musik.gallery';
const single = new Set(['src', 'href', 'poster', 'data-original', 'data-src', 'action', 'formaction']);
const multiple = new Set(['srcset', 'imagesrcset', 'data-preview-srcset']);
const brand = /^\/(?:brand-title(?:-old)?\.svg|favicon\.(?:ico|svg))$/;

// In srcset the URL token can contain commas. Only a trailing comma
// or a comma following a density/width descriptor ends a candidate.
function inspectSrcset(value, inspect) {
  let descriptor = false;
  for (const match of value.matchAll(/\S+/g)) {
    let token = match[0];
    while (token) {
      if (descriptor) {
        const comma = token.indexOf(',');
        if (comma < 0) break;
        token = token.slice(comma + 1);
        descriptor = false;
      } else {
        inspect(token.replace(/,+$/, ''));
        descriptor = !token.endsWith(',');
        break;
      }
    }
  }
}

// Only read the generated edition. Never infer ownership from filenames or
// hash fragments, and never derive a filesystem deletion path from HTML.
export async function cleanPublicOutput(output) {
  const files = new Map();
  const posts = [];
  const galleriesById = new Set();
  const minorsById = new Set();
  for await (const file of walk(output)) {
    const path = '/' + relative(output, file).split(sep).join('/');
    files.set(path, file);
    const match = /^\/(posts|g|m)\/([^/]+)\/index\.html$/.exec(path);
    if (!match) continue;
    const [, kind, id] = match;
    if (kind === 'posts') posts.push({ id });
    else (kind === 'g' ? galleriesById : minorsById).add(id);
  }
  if (!files.has('/index.html')) throw new Error('공개 빌드의 홈이 없습니다.');
  const visible = publicLinkPolicy({ posts, galleriesById, minorsById });
  const used = new Set();
  const problems = new Set();

  for (const [path, file] of files) {
    if (!/\.(?:html?|css|webmanifest|json)$/i.test(path)) continue;
    const base = new URL(path.replace(/index\.html$/, ''), site);
    const text = await readFile(file, 'utf8');
    function inspect(value) {
      if (!value || value.startsWith('#') || value.startsWith('data:')) return;
      if (!visible(value, base)) {
        problems.add(path + ' (공개되지 않은 내부 주소)');
        return;
      }
      let url;
      try { url = new URL(value, base); } catch { return; }
      if (!['musik.gallery', 'www.musik.gallery'].includes(url.hostname)) return;
      const name = decodeURIComponent(url.pathname);
      if (!image.test(name)) return;
      if (files.has(name)) used.add(name);
      else if (name.startsWith('/_astro/')) problems.add(path + ' (이미지 누락)');
    }
    function css(value) {
      for (const match of value.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi)) {
        inspect((match[1] ?? match[2] ?? match[3]).trim());
      }
    }
    function visit(node) {
      if (node.tagName === 'private') problems.add(path + ' (처리되지 않은 비공개 구간)');
      if (node.tagName === 'style') css(node.childNodes.map(child => child.value).join(''));
      for (const { name, value } of node.attrs ?? []) {
        if (single.has(name) || (node.tagName === 'object' && name === 'data')) inspect(value);
        else if (multiple.has(name)) inspectSrcset(value, inspect);
        else if (name === 'style') css(value);
      }
      for (const child of node.content?.childNodes ?? node.childNodes ?? []) visit(child);
    }
    if (/\.html?$/i.test(path)) visit(parse(text));
    else if (/\.css$/i.test(path)) css(text);
    else if (/\.webmanifest$/i.test(path)) {
      for (const icon of JSON.parse(text).icons ?? []) inspect(icon.src);
    } else if (path.startsWith('/quotes-data/')) {
      for (const quote of JSON.parse(text)) inspect(quote.source?.url);
    }
  }

  let count = 0;
  for (const [path, file] of files) {
    if (image.test(path) && !used.has(path) && !brand.test(path)) {
      await unlink(file);
      count++;
    }
  }
  if (problems.size) throw new Error('공개 빌드 확인 필요\n' + [...problems].slice(0, 8).join('\n'));
  return count;
}
