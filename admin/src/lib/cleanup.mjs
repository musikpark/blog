import { lstatSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { contentRoot, draftsRoot, trashRoot, uploadsRoot } from '../../paths.mjs';
import { ImageError, uploading, uploadName } from './images.mjs';
import { fileVersion } from './image-cache.mjs';
import { uploadsIn } from '../media.mjs';

const day = 24 * 60 * 60 * 1000;

function entries(dir, optional = false) {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat && optional) return [];
  if (!stat?.isDirectory()) throw new ImageError('이미지와 문서의 저장 경로를 확인하세요.', 409);
  return readdirSync(dir, { withFileTypes: true });
}

function collectReferences(dir, used, optional = false) {
  for (const entry of entries(dir, optional)) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new ImageError('문서 폴더의 바로가기를 확인하세요.', 409);
    if (entry.isDirectory()) {
      collectReferences(path, used);
      continue;
    }
    if (!/\.mdx?(?:\.published)?$/i.test(entry.name)) continue;
    if (!entry.isFile()) throw new ImageError('문서의 파일 형식을 확인하세요.', 409);
    const text = readFileSync(path, 'utf8');
    if (!/uploads[\\/]/i.test(text)) continue;
    // Preserve literal references even in frontmatter, Markdown and unfinished MDX.
    // An independent imgs/ copy does not need its private uploads/ counterpart.
    for (const match of text.matchAll(/uploads[\\/]+/gi)) {
      const start = match.index + match[0].length;
      const tail = text.slice(start, start + 255).split(/["\\/\r\n]/, 1)[0];
      for (const ext of tail.matchAll(/\.(?:jpe?g|png|webp|gif|avif)/gi)) {
        const name = tail.slice(0, ext.index + ext[0].length);
        used.add(name);
        if (name.includes('%')) {
          try { used.add(decodeURIComponent(name)); } catch { /* Incomplete URL. */ }
        }
      }
    }
    if (text.includes('\\')) {
      for (const ref of uploadsIn(text)) used.add(ref.name);
    }
  }
}

function referencedUploads() {
  const used = new Set();
  collectReferences(draftsRoot, used, true);
  collectReferences(trashRoot, used, true);
  collectReferences(join(contentRoot, 'post'), used);
  return used;
}

// Called only after activation or a successful gallery save. Keep the reference
// check and removal synchronous so another editor save cannot interleave them.
export function cleanCopiedUploads(versions, destination) {
  if (!versions.size) return;
  try {
    const used = referencedUploads();
    for (const [name, version] of versions) {
      if (used.has(name) || uploading(name) || !uploadName.test(name)) continue;
      const source = join(uploadsRoot, name);
      const stat = lstatSync(source, { bigint: true, throwIfNoEntry: false });
      // Re-uploading even identical bytes refreshes the file's timestamps.
      if (!stat?.isFile() || fileVersion(source, stat) !== version) continue;
      const copy = lstatSync(join(destination, name), { bigint: true, throwIfNoEntry: false });
      if (copy?.isFile() && copy.size === stat.size) unlinkSync(source);
    }
  } catch (error) {
    // Publication already succeeded. Leave uncertain files for the manual scan.
    console.error('Upload cleanup skipped:', error);
  }
}

// Manual scans also protect recent uploads, including unsaved edits.
export function scanUploads() {
  const files = entries(uploadsRoot, true).filter(e => e.isFile() && uploadName.test(e.name));
  const unused = [];
  let recent = 0;
  if (files.length) {
    const used = referencedUploads();
    const cutoff = Date.now() - day;
    for (const { name } of files) {
      if (used.has(name)) continue;
      const stat = lstatSync(join(uploadsRoot, name));
      if (!stat.isFile()) continue;
      if (stat.mtimeMs > cutoff || uploading(name)) {
        recent++;
        continue;
      }
      unused.push({ name, size: stat.size, modified: Math.floor(stat.mtimeMs) });
    }
  }
  unused.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name));
  return { unused, recent };
}

export function deleteUploads(selection) {
  const { unused } = scanUploads();
  const candidates = new Map(unused.map(file => [file.name, file]));
  const paths = selection.map(({ name, size, modified }) => {
    const file = candidates.get(name);
    if (!file || file.size !== size || file.modified !== modified) {
      throw new ImageError('사용 중이거나 변경된 이미지가 있습니다. 다시 검사하세요.', 409);
    }
    candidates.delete(name);
    return join(uploadsRoot, file.name);
  });
  for (const path of paths) unlinkSync(path);
}
