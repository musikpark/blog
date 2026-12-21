import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { imagesRoot, uploadsRoot } from '../../paths.mjs';
import { uploadsIn } from '../media.mjs';
import { formats, maxImageBytes, uploadName } from '../image-options.mjs';
import { cachedImage, fileVersion } from './image-cache.mjs';

export class ImageError extends Error {
  constructor(message, status = 415) {
    super(message);
    this.status = status;
  }
}

const limits = { limitInputPixels: 50_000_000, failOn: 'error' };

function rasterSignature(bytes) {
  const head = bytes.toString('latin1', 0, 12);
  return head.startsWith('\xff\xd8\xff') || head.startsWith('\x89PNG\r\n\x1a\n') ||
    /^GIF8[79]a/.test(head) || (head.startsWith('RIFF') && head.endsWith('WEBP')) ||
    head.slice(4) === 'ftypavif' || head.slice(4) === 'ftypavis';
}

async function checkImage(bytes) {
  if (bytes.length > maxImageBytes) throw new ImageError('이미지는 한 장에 10MB까지 첨부할 수 있습니다.', 413);
  if (!rasterSignature(bytes)) throw new ImageError('JPEG, PNG, WebP, GIF, AVIF 이미지를 선택하세요.');
  try {
    const image = sharp(bytes, { ...limits, animated: true });
    const info = await image.metadata();
    const format = info.format === 'heif' && info.compression === 'av1' ? 'avif' : info.format;
    if (Object.hasOwn(formats, format) && info.width * info.height <= limits.limitInputPixels) {
      // Decode the first frame to catch truncated files without changing the original.
      await sharp(bytes, limits).resize(1, 1).png().toBuffer();
      return formats[format];
    }
  } catch { /* Return a single error for corrupt and unsupported input. */ }
  throw new ImageError('이미지 형식이나 해상도를 확인하세요. 최대 5천만 화소까지 지원합니다.');
}

// Reserve each candidate while comparing and saving. Separate tabs can upload concurrently.
const pending = new Map();
export { uploadName };
export const uploading = name => pending.has(name);

function originalName(input, ext) {
  const clean = input.normalize('NFC').trim().replace(/^[.\s]+/, '')
    .replace(/[\\/:*?"<>|#%\x00-\x1f\x7f]/g, '_');
  const suffix = clean.match(/\.[^.]+$/)?.[0] ?? '';
  const stem = clean.slice(0, clean.length - suffix.length) || 'image';
  const extension = suffix.slice(1).toLowerCase().replace(/^jpeg$/, 'jpg') === ext ? suffix : '.' + ext;
  // Leave room for Astro's generated filenames and numbered duplicates.
  let base = '';
  if (Buffer.byteLength(stem) <= 210) return { base: stem, extension };
  for (const char of stem) {
    if (Buffer.byteLength(base + char) > 210) break;
    base += char;
  }
  return { base, extension };
}

export async function storeImage(bytes, original = '', destination = imagesRoot) {
  const ext = await checkImage(bytes);
  // Older editor tabs send just the bytes.
  const { base, extension } = original ? originalName(original, ext) :
    { base: createHash('sha256').update(bytes).digest('hex').slice(0, 32), extension: '.' + ext };
  await mkdir(uploadsRoot, { recursive: true, mode: 0o700 });
  for (let n = 1; ; n++) {
    const name = base + (n === 1 ? '' : '-' + n) + extension;
    while (pending.has(name)) await pending.get(name);
    const saving = save(bytes, name, destination);
    pending.set(name, saving);
    try {
      if (await saving) return 'uploads/' + name;
    } finally {
      pending.delete(name);
    }
  }
}

async function save(bytes, name, destination) {
  const target = join(uploadsRoot, name);
  for (const path of [join(destination, name), target]) {
    const existing = await lstat(path).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!existing) continue;
    if (!existing.isFile() || existing.size !== bytes.length || !(await readFile(path)).equals(bytes)) return false;
    if (path === target) {
      // A reused upload also needs time to reach the next autosave.
      const now = new Date();
      await utimes(target, now, now);
      return true;
    }
  }
  const tmp = join(uploadsRoot, randomUUID() + '.tmp');
  try {
    await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 });
    // Expose only a complete file, without replacing a concurrently created original.
    await link(tmp, target);
    return true;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return false;
  } finally {
    await rm(tmp, { force: true });
  }
}

export const isAvifSequence = bytes => bytes.toString('ascii', 4, 12) === 'ftypavis';

export async function thumbnail(name, asset = false, root = imagesRoot) {
  if (asset) {
    if (!/\.(?:avif|webp|png|jpe?g|gif)$/i.test(name)) return null;
    let dir = root;
    for (const part of name.split('/')) {
      if (!part || part === '.' || part === '..' || /[\\:\x00-\x1f]|[. ]$/.test(part)) return null;
      if (!(await lstat(dir)).isDirectory()) return null;
      dir = join(dir, part);
    }
  } else if (!uploadName.test(name)) return null;
  const file = join(asset ? root : uploadsRoot, name);
  const stat = await lstat(file, { bigint: true }).catch(() => null);
  if (!stat?.isFile() || stat.size > maxImageBytes) return null;
  const version = fileVersion(file, stat);
  return cachedImage('thumb:' + version, async () => {
    // A queued job can outlive a file replacement. Check the opened file again.
    const handle = await open(file, 'r');
    let bytes;
    try {
      if (fileVersion(file, await handle.stat({ bigint: true })) !== version) {
        throw new ImageError('이미지가 변경됐습니다.', 409);
      }
      bytes = await handle.readFile();
    } finally { await handle.close(); }
    // The bundled decoder cannot thumbnail AVIF sequences. Let the browser play them.
    if (asset && name.toLowerCase().endsWith('.avif') && isAvifSequence(bytes)) return bytes;
    return sharp(bytes, limits).autoOrient()
      .resize(200, 200, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
  });
}

// Reuse verified uploads without ever overwriting a shared original.
export async function copyUploads(names, destination, verifiedRoot) {
  const versions = new Map();
  const files = [];
  for (const name of names) {
    if (!uploadName.test(name)) throw new ImageError('첨부 파일 이름을 확인하세요.');
    const source = join(uploadsRoot, name);
    const target = join(destination, name);
    const stat = await lstat(source, { bigint: true }).catch(() => null);
    if (!stat?.isFile() || stat.size > maxImageBytes) throw new ImageError('첨부 파일을 확인하세요. ' + name, 404);
    versions.set(name, fileVersion(source, stat));
    const existing = await lstat(target, { bigint: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (existing && (!existing.isFile() || existing.size !== stat.size ||
        !(await readFile(target)).equals(await readFile(source)))) {
      throw new ImageError('같은 이름의 다른 이미지가 있습니다. ' + name, 409);
    }
    if (!existing) files.push({ source, target, name });
  }
  if (files.length) await mkdir(destination, { recursive: true });
  for (const { source, target, name } of files) {
    const bytes = await readFile(source);
    const ext = name.split('.').pop().toLowerCase().replace(/^jpeg$/, 'jpg');
    // At activation compare with the exact bytes built by Astro instead of decoding a second time.
    const valid = verifiedRoot ? (await readFile(join(verifiedRoot, name))).equals(bytes) : await checkImage(bytes) === ext;
    if (!valid) {
      throw new ImageError('첨부 파일이 변경됐습니다. ' + name, 409);
    }
    await writeFile(target, bytes, { flag: 'wx' });
  }
  return versions;
}

export async function publishImages(body, destination = imagesRoot, coverUpload) {
  const references = [...uploadsIn(body)];
  const names = new Set(references.map(ref => ref.name));
  if (coverUpload) names.add(coverUpload);
  const uploads = await copyUploads(names, destination);
  let result = '', last = 0;
  for (const { from, to, name } of references) {
    result += body.slice(last, from) + 'imgs/' + name;
    last = to;
  }
  return { body: result + body.slice(last), uploads };
}
