import { lstat, readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const image = /\.(?:avif|webp|png|jpe?g|gif|svg)$/i;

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
