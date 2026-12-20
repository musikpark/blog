import { lstat, readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { contentRoot, draftsRoot, imagesRoot, trashRoot } from '../../paths.mjs';

const source = /\.(?:mdx?|astro|[cm]?[jt]sx?|css|s[ac]ss|less|html?|jsonc?|ya?ml|toml|svg|vue|svelte)$/i;
const image = /\.(?:avif|webp|png|jpe?g|gif|svg)$/i;
const normalize = text => text.normalize('NFC').toLowerCase();

// The post image glob emits originals even for excluded posts. Inspect final
// output, including download links and lightbox data, independently of scanAssets.
// Keep unknown naming schemes, transformed variants and all source files intact.
export async function unusedOriginals(output, originals) {
  const names = new Set();
  for await (const path of walk(originals, true)) names.add(basename(path));
  const candidates = new Map();
  const used = new Set();
  for await (const path of walk(output)) {
    if (dirname(path) === join(output, '_astro') && image.test(path)) {
      const match = /^(.+)(\.[\w-]{8})(\.[^.]+)$/.exec(basename(path));
      if (match && names.has(match[1] + match[3])) candidates.set(path, match[2]);
    }
    if (/\.(?:html?|[cm]?js|css|json|xml|svg|webmanifest|txt)$/i.test(path)) {
      const text = await readFile(path, 'utf8');
      for (const match of text.matchAll(/\.[\w-]{8}(?=\.)/g)) used.add(match[0]);
    }
  }
  return new Set([...candidates].filter(([, hash]) => !used.has(hash)).map(([path]) => path));
}

export async function* walk(dir, optional = false) {
  const stat = await lstat(dir).catch(error => {
    if (!optional || error.code !== 'ENOENT') throw error;
  });
  if (!stat) return;
  if (!stat.isDirectory()) throw new Error('이미지 검사 폴더를 확인하세요.');
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error('이미지 검사 경로에 심볼릭 링크가 있습니다.');
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
  }
}

// Index by filename once. A bare name protects all ambiguous matches, while a
// path under imgs/ identifies the exact file. Never execute draft MDX.
function markReferences(text, names, used) {
  const input = normalize(text.replaceAll('\\', '/'));
  for (const match of input.matchAll(/\.(?:avif|webp|png|jpe?g|gif|svg)\b/g)) {
    const end = match.index + match[0].length;
    // Start with the longest plausible filename, preserving spaces in names.
    const prefix = input.slice(Math.max(0, end - 4096), end);
    const tail = prefix.slice(-256);
    for (const start of tail.matchAll(/(?:^|(?<=[\s/"'(\x60\[=<>:]))/g)) {
      const file = tail.slice(start.index);
      const paths = names.get(file);
      if (!paths) continue;
      const exact = paths.find(path => prefix.endsWith('imgs/' + path));
      if (exact) used.add(exact);
      else if (prefix.endsWith('uploads/' + file) && /^[a-f0-9]{32}\./.test(file)) break;
      else for (const path of paths) used.add(path);
      break;
    }
  }
}

export async function scanAssets() {
  const root = dirname(contentRoot);
  // A container mounting only content and images cannot verify site UI imports.
  for (const dir of [contentRoot, ...['components', 'pages', 'styles', 'lib'].map(name => join(root, name))]) {
    if (!(await lstat(dir)).isDirectory()) throw new Error('블로그 소스 폴더를 확인하세요.');
  }
  const files = [];
  const names = new Map();
  for await (const path of walk(imagesRoot)) {
    if (!image.test(path)) continue;
    const name = relative(imagesRoot, path).split(sep).join('/');
    const key = normalize(name);
    const base = key.split('/').at(-1);
    if (!names.has(base)) names.set(base, []);
    names.get(base).push(key);
    files.push({ path, name, key });
  }

  const used = new Set();
  for (const dir of [root, draftsRoot, trashRoot]) {
    for await (const path of walk(dir, dir !== root)) {
      if (!source.test(path)) continue;
      const text = await readFile(path, 'utf8');
      markReferences(text, names, used);
      if (text.includes('%')) {
        const decoded = text.replace(/(?:%[\da-f]{2})+/gi, part => {
          try { return decodeURIComponent(part); } catch { return part; }
        });
        if (decoded !== text) markReferences(decoded, names, used);
      }
    }
  }
  const unused = [];
  for (const { path, name, key } of files) {
    if (used.has(key)) continue;
    const stat = await lstat(path);
    if (stat.isFile()) unused.push({ name, size: stat.size, modified: Math.floor(stat.mtimeMs) });
  }
  unused.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
  return { total: files.length, unused, recent: 0 };
}
