import { readFile, lstat } from 'node:fs/promises';
import { join, relative, basename, sep } from 'node:path';
import { contentRoot, draftsRoot, trashRoot, uploadsRoot, imagesRoot } from '../../paths.mjs';
import { walk } from './asset-scan.mjs';
import { splitDocument } from './library.mjs';
import { uploadName } from './images.mjs';

export const kinds = ['gallery', 'minor-gallery'];
export const dirs = { assets: imagesRoot, uploads: uploadsRoot,
  gallery: join(contentRoot, 'gallery'), 'minor-gallery': join(contentRoot, 'minor-gallery') };

export async function* documents({ imageReferencesOnly = false } = {}) {
  for (const [scope, dir] of [['게시글', join(contentRoot, 'post')], ['초안', draftsRoot], ['휴지통', trashRoot]]) {
    for await (const path of walk(dir, scope !== '게시글')) {
      if (!/\.mdx?$/i.test(path)) continue;
      const file = relative(dir, path).split(sep).join('/');
      const source = await readFile(path, 'utf8');
      const label = scope + ' · ' + file;
      if (imageReferencesOnly && !source.includes('imgs/') && !source.includes('uploads/')) continue;
      let parsed;
      try { parsed = splitDocument(source); }
      catch { yield { label, source, error: '문서 앞부분의 YAML을 확인하세요.' }; continue; }
      const url = scope === '휴지통' ? '/trash/' : scope === '초안'
        ? '/write/?draft=' + basename(file, '.mdx')
        : basename(file).startsWith('_') ? '' : '/write/?post=' + encodeURIComponent(file.replace(/\.mdx?$/, ''));
      yield { label, url, source, ...parsed };
    }
  }
}

export async function* imageFiles(scopes) {
  for (const scope of scopes) {
    const root = dirs[scope];
    for await (const path of walk(root, scope === 'uploads')) {
      const name = relative(root, path).split(sep).join('/');
      if (scope === 'uploads' ? !uploadName.test(name) : !/\.(?:avif|webp|png|jpe?g|gif|svg)$/i.test(name)) continue;
      yield { scope, name, path, key: scope + '/' + name };
    }
  }
}

export async function usage(dir) {
  let bytes = 0;
  for await (const file of walk(dir, true)) bytes += (await lstat(file)).size;
  return bytes;
}

export function sizeLabel(bytes) {
  const i = Math.min(3, Math.floor(Math.log(Math.max(1, bytes)) / Math.log(1024)));
  return (bytes / 1024 ** i).toFixed(i ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB'][i];
}
