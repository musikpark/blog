import { lstatSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { contentRoot, draftsRoot, trashRoot, uploadsRoot } from '../../paths.mjs';
import { ImageError, uploading, uploadName } from './images.mjs';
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
    // Preserve literal references even in frontmatter, Markdown and unfinished MDX.
    // An independent imgs/ copy does not need its private uploads/ counterpart.
    for (const match of text.matchAll(/uploads[\\/]+([a-f0-9]{32}\.(?:jpg|png|webp|gif|avif))/gi)) {
      used.add(match[1].toLowerCase());
    }
    if (text.includes('\\')) {
      for (const ref of uploadsIn(text)) used.add(ref.name);
    }
  }
}

// Run only on explicit scans. In the single editor process, no save, restore or
// publication can interleave the final reference check and unlink operations.
export function scanUploads() {
  const files = entries(uploadsRoot, true).filter(e => e.isFile() && uploadName.test(e.name));
  const unused = [];
  let recent = 0;
  if (files.length) {
    const used = new Set();
    collectReferences(draftsRoot, used, true);
    collectReferences(trashRoot, used, true);
    collectReferences(join(contentRoot, 'post'), used);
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
